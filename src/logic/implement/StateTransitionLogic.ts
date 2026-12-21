import { injectable } from "inversify";
import {
  LABEL_PREFIX_STATUS,
  STATE_TRANSITIONS,
} from "../../../core/entities/constants/index.ts";
import type {
  StateTransitionRuleDto,
  TransitionEvaluationResultDto,
} from "../../../core/entities/dto/index.ts";
import { isAcceptanceCriteriaSatisfied } from "../../../core/entities/utility/index.ts";
import {
  type BodyVo,
  KanbanStatus,
  PullRequestNumber,
  type RepositoryHierarchyRoleValue,
  RepositoryHierarchyRoleVo,
  TextVo,
  TransitionEvaluationOutcomeVo,
  type TransitionEventVo,
} from "../../../core/entities/vo/index.ts";
import type {
  EvaluateTransitionInput,
  IStateTransitionLogic,
  ResolveLockKeyInput,
} from "../interfaces/IStateTransitionLogic.ts";

const result = (
  outcome:
    | "accepted"
    | "skipped_unmatched"
    | "skipped_untrusted"
    | "escalate_wait",
  rule: StateTransitionRuleDto | null,
  to: KanbanStatus | null,
): TransitionEvaluationResultDto => ({
  outcome: new TransitionEvaluationOutcomeVo(outcome),
  stage: rule ? new TextVo(rule.stage.getValue()) : null,
  expectedFrom: rule ? rule.from : [],
  to,
});

const buildDiagramNodes = (
  roleVo: RepositoryHierarchyRoleVo,
): readonly (readonly [string, string, string])[] => [
  [roleVo.groupStatus.getValue(), "PRJ", `"${roleVo.parentTerm}"`],
  ...(roleVo.isParent ? ([["sync", "SYN", '"Sync"']] as const) : []),
  ["backlog", "B", '"Backlog"'],
  ["ready", "RD", '"Ready"'],
  ["inprogress", "IP", '"InProgress"'],
  ["inreview", "IR", '"InReview"'],
  ["release", "REL", '"Release"'],
  ["wait", "W", '"Wait"'],
  ["done", "DN", '"Done"'],
];

const DIAGRAM_STAGE_META: Readonly<
  Record<string, { readonly order: number; readonly label: string }>
> = {
  "project-decomposer": { order: 1, label: "🤖 1. project-decomposer" },
  "spec-writer": { order: 2, label: "🤖 2. spec-writer" },
  implementer: { order: 3, label: "🤖 3. implementer" },
  "review-gate": { order: 4, label: "🤖 4. review-gate" },
  "revise-pr": { order: 5, label: "🤖 5. revise-pr" },
  "approve-release": { order: 6, label: "🤖 6. approve-release" },
  "advance-parent": { order: 6.5, label: "🤖 6/7/9. advance-parent" },
  "auto-merge-gate3": { order: 7, label: "🤖 7. auto-merge-gate3" },
  "deploy-and-loop": { order: 8, label: "🤖 8. deploy-and-loop" },
};

const DIAGRAM_LABEL_ORDER: ReadonlyMap<string, number> = new Map(
  Object.values(DIAGRAM_STAGE_META).map((m) => [m.label, m.order]),
);

const nodeIndex = (
  nodes: readonly (readonly [string, string, string])[],
  status: KanbanStatus,
): number => nodes.findIndex(([v]) => v === status.getValue());

const toPositiveInt = (
  raw: PullRequestNumber | number | null | undefined,
): number | null => {
  if (raw === null || raw === undefined) return null;
  const n = raw instanceof PullRequestNumber ? raw.getValue() : Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

@injectable()
export class StateTransitionLogic implements IStateTransitionLogic {
  getRulesForStage(stage: string): readonly StateTransitionRuleDto[] {
    const rules = STATE_TRANSITIONS.filter((r) => r.stage.getValue() === stage);
    if (rules.length === 0) {
      throw new Error(`状態遷移表に未定義のステージです: ${stage}`);
    }
    return rules;
  }

  resolveRule(
    stage: string,
    from?: KanbanStatus | null,
    event?: TransitionEventVo,
  ): StateTransitionRuleDto {
    const stageRules = this.getRulesForStage(stage);
    const byEvent = event
      ? stageRules.filter((r) => r.on.equals(event))
      : stageRules;
    if (byEvent.length === 0) {
      throw new Error(
        `状態遷移表にないステージ／イベントです: ${stage} (${event?.getValue() ?? ""})`,
      );
    }
    if (from) {
      const matched = byEvent.find((r) => r.from.some((f) => f.equals(from)));
      if (!matched) {
        throw new Error(
          `状態遷移表にない遷移元ステータスです: ${stage} from=${from.getValue()}`,
        );
      }
      return matched;
    }
    const first = byEvent[0];
    if (!first) {
      throw new Error(`状態遷移表に未定義のステージです: ${stage}`);
    }
    return first;
  }

  resolveTargetStatus(
    stage: string,
    from?: KanbanStatus | null,
    event?: TransitionEventVo,
  ): KanbanStatus {
    const rule = this.resolveRule(stage, from, event);
    if (from) {
      this.assertValidTransition(stage, from, rule.to);
    }
    return rule.to;
  }

  resolveFailureStatus(
    stage: string,
    from?: KanbanStatus | null,
    event?: TransitionEventVo,
  ): KanbanStatus {
    const rule = this.resolveRule(stage, from, event);
    if (from) {
      this.assertValidTransition(stage, from, rule.onFailure);
    }
    return rule.onFailure;
  }

  resolveInProgressStatus(stage: string): KanbanStatus {
    const rules = this.getRulesForStage(stage);
    return rules.find((r) => r.via !== null)?.via ?? KanbanStatus.InProgress;
  }

  isAllowedFromStatus(
    stage: string,
    status: KanbanStatus | null | undefined,
    options?: {
      readonly allowInProgress?: boolean;
      readonly event?: TransitionEventVo;
    },
  ): boolean {
    if (!status) return false;
    const allRules = this.getRulesForStage(stage),
      event = options?.event,
      rules = event ? allRules.filter((r) => r.on.equals(event)) : allRules;
    if (rules.some((r) => r.from.some((f) => f.equals(status)))) {
      return true;
    }
    return (
      options?.allowInProgress === true &&
      status.equals(KanbanStatus.InProgress)
    );
  }

  resolveLockKey(input: ResolveLockKeyInput): TextVo {
    const rules = this.getRulesForStage(input.stage);
    const scope = rules[0]?.lockScope.getValue();
    const slug = input.repository.getValue();
    switch (scope) {
      case "issue": {
        const issueNum = input.issueNumber?.getValue();
        if (!issueNum) {
          throw new Error(
            `lockKey を解決できません（ステージ "${input.stage}" には Issue 番号が必要）。`,
          );
        }
        return new TextVo(`toheros-${slug}-issue-${issueNum}`);
      }
      case "issue_or_pr": {
        const issueNum = input.issueNumber?.getValue();
        if (issueNum) {
          return new TextVo(`toheros-${slug}-issue-${issueNum}`);
        }
        const prNum = toPositiveInt(input.pullRequestNumber);
        if (prNum) {
          return new TextVo(`toheros-${slug}-pr-${prNum}`);
        }
        throw new Error("lockKey を解決できません（Issue / PR 番号が不明）。");
      }
      case "parent_issue": {
        const parentNum =
          input.parentIssueNumber?.getValue() ?? input.issueNumber?.getValue();
        if (!parentNum) {
          throw new Error(
            `lockKey を解決できません（ステージ "${input.stage}" には親 Issue 番号が必要）。`,
          );
        }
        return new TextVo(`toheros-${slug}-issue-${parentNum}`);
      }
      case "deploy":
        return new TextVo(`toheros-${slug}-deploy`);
      default:
        throw new Error(`未対応の lockScope です: ${String(scope)}`);
    }
  }

  evaluateTransition(
    input: EvaluateTransitionInput,
  ): TransitionEvaluationResultDto {
    const candidates = STATE_TRANSITIONS.filter(
      (r) => r.stage.getValue() === input.stage && r.on.equals(input.event),
    );
    if (candidates.length === 0) return result("skipped_unmatched", null, null);
    const trustedOk = candidates.filter(
      (r) =>
        r.actor.getValue() !== "trusted_collaborator" || input.actorTrusted,
    );
    const first = candidates[0];
    if (trustedOk.length === 0) {
      return result("skipped_untrusted", first ?? null, null);
    }
    const matchedFrom = trustedOk.find(
      (r) =>
        input.currentStatus !== null &&
        r.from.some((f) => f.equals(input.currentStatus)),
    );
    const matchedVia = matchedFrom
      ? null
      : trustedOk.find(
          (r) =>
            input.currentStatus !== null &&
            Boolean(r.via?.equals(input.currentStatus)) &&
            r.completionGuards.length > 0,
        );
    const matched = matchedFrom ?? matchedVia ?? null;
    if (!matched)
      return result("skipped_unmatched", trustedOk[0] ?? null, null);
    const requiredGuards = matchedFrom
      ? matchedFrom.guards.length > 0
        ? matchedFrom.guards
        : [matchedFrom.guard]
      : matched.completionGuards;
    const satisfied = new Set(
      (input.satisfiedGuards ?? []).map((g) => g.getValue()),
    );
    const guardOk = requiredGuards.every(
      (g) => g.getValue() === "none" || satisfied.has(g.getValue()),
    );
    return guardOk
      ? result("accepted", matched, matched.to)
      : result("escalate_wait", matched, matched.onFailure);
  }

  assertValidTransition(
    stage: string,
    from: KanbanStatus,
    to: KanbanStatus,
  ): StateTransitionRuleDto {
    const rule = STATE_TRANSITIONS.find((r) => {
      if (r.stage.getValue() !== stage) return false;
      const matchesFrom = r.from.some((f) => f.equals(from));
      const matchesTarget =
        r.to.equals(to) ||
        r.alternateTargets.some((t) => t.equals(to)) ||
        r.onFailure.equals(to);
      if (matchesFrom && (matchesTarget || Boolean(r.via?.equals(to)))) {
        return true;
      }
      return Boolean(r.via?.equals(from)) && matchesTarget;
    });
    if (!rule) {
      throw new Error(
        `状態遷移表にない遷移です: ${stage} ${from.getValue()} -> ${to.getValue()}`,
      );
    }
    return rule;
  }

  isAcceptanceCriteriaSatisfied(
    issueBody: BodyVo | string | null | undefined,
  ): boolean {
    const raw =
      typeof issueBody === "string" ? issueBody : (issueBody?.getValue() ?? "");
    return isAcceptanceCriteriaSatisfied(raw);
  }

  renderReadmeStateDiagramMermaid(
    role: RepositoryHierarchyRoleValue | RepositoryHierarchyRoleVo = "child",
  ): string {
    const roleVo =
        role instanceof RepositoryHierarchyRoleVo
          ? role
          : role === "parent"
            ? RepositoryHierarchyRoleVo.Parent
            : RepositoryHierarchyRoleVo.Child,
      diagramNodes = buildDiagramNodes(roleVo),
      inactiveGroup = roleVo.isParent
        ? KanbanStatus.TaskGroup
        : KanbanStatus.ProjectGroup,
      isShown = (s: KanbanStatus): boolean =>
        !s.equals(inactiveGroup) && nodeIndex(diagramNodes, s) >= 0;
    const human = new Map<string, Set<string>>();
    const solid = new Map<string, Set<string>>();
    const dotted = new Map<string, Set<string>>();
    const add = (
      map: Map<string, Set<string>>,
      from: KanbanStatus,
      to: KanbanStatus,
      label: string,
    ) => {
      if (!isShown(from) || !isShown(to)) return;
      const key = `${nodeIndex(diagramNodes, from)}:${nodeIndex(diagramNodes, to)}`;
      const set = map.get(key) ?? new Set<string>();
      set.add(label);
      map.set(key, set);
    };
    for (const r of STATE_TRANSITIONS) {
      const stage = r.stage.getValue();
      const wfLabel = DIAGRAM_STAGE_META[stage]?.label ?? `🤖 ${stage}`;
      const canWait = r.canEscalateToWait.getValue();
      for (const f of r.from) {
        if (
          !isShown(f) ||
          (stage === "advance-parent" && !f.isGroup() && !f.isSync())
        )
          continue;
        if (stage === "kanban-sync") {
          if (r.on.getValue() === "issues.labeled") {
            for (const target of [r.to, ...r.alternateTargets]) {
              add(
                human,
                f,
                target,
                `👤 ${LABEL_PREFIX_STATUS}${target.getValue()}`,
              );
            }
          } else if (
            r.on.getValue() === "issues.closed" &&
            r.to.equals(KanbanStatus.Done)
          ) {
            add(
              human,
              f,
              r.to,
              `👤 Close → ${LABEL_PREFIX_STATUS}${r.to.getValue()}`,
            );
          }
          continue;
        }
        if (r.via) {
          add(solid, f, r.via, wfLabel);
          add(solid, r.via, r.to, wfLabel);
          for (const alt of r.alternateTargets) {
            add(solid, r.via, alt, wfLabel);
          }
          if (canWait && !f.equals(r.onFailure)) {
            add(dotted, f, r.onFailure, wfLabel);
          }
          if (canWait && !r.via.equals(r.onFailure)) {
            add(dotted, r.via, r.onFailure, wfLabel);
          }
        } else {
          add(solid, f, r.to, wfLabel);
          for (const alt of r.alternateTargets) {
            if (stage === "advance-parent" && alt.equals(KanbanStatus.Release))
              continue;
            add(solid, f, alt, wfLabel);
          }
          if (canWait && !f.equals(r.onFailure)) {
            add(dotted, f, r.onFailure, wfLabel);
          }
        }
      }
    }
    const sortedKeys = (map: Map<string, Set<string>>): string[] =>
      [...map.keys()].sort((a, b) => {
        const [a1 = 0, a2 = 0] = a.split(":").map(Number);
        const [b1 = 0, b2 = 0] = b.split(":").map(Number);
        return a1 - b1 || a2 - b2;
      });
    const edge = (
      map: Map<string, Set<string>>,
      key: string,
      arrow: string,
    ): string => {
      const [fi = 0, ti = 0] = key.split(":").map(Number);
      const labels = [...(map.get(key) ?? [])]
        .sort(
          (a, b) =>
            (DIAGRAM_LABEL_ORDER.get(a) ?? 99) -
              (DIAGRAM_LABEL_ORDER.get(b) ?? 99) || a.localeCompare(b),
        )
        .join("<br/>");
      return `    ${diagramNodes[fi]?.[1]} ${arrow}|"${labels}"| ${diagramNodes[ti]?.[1]}`;
    };
    const lines = [
      "```mermaid",
      "flowchart LR",
      ...diagramNodes.map(([, id, label]) => `    ${id}[${label}]`),
      `    ${diagramNodes.map(([, id]) => id).join(" ~~~ ")}`,
      ...sortedKeys(human).map((k) => edge(human, k, "==>")),
      ...sortedKeys(solid).map((k) => edge(solid, k, "-->")),
      ...sortedKeys(dotted).map((k) => edge(dotted, k, "-.->")),
      "```",
    ];
    return lines.join("\n");
  }
}
