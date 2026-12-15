import { injectable } from "inversify";
import { STATE_TRANSITIONS } from "../../../core/entities/constants/index.ts";
import type {
  StateTransitionRuleDto,
  TransitionEvaluationResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  KanbanStatus,
  PullRequestNumber,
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

const DIAGRAM_NODES: readonly (readonly [string, string, string])[] = [
  ["backlog", "B", '"Backlog"'],
  ["project", "PRJ", '"Project"'],
  ["ready", "RD", '"Ready"'],
  ["inprogress", "IP", '"InProgress"'],
  ["inreview", "IR", '"InReview"'],
  ["release", "REL", '"Release"'],
  ["done", "DN", '"Done"'],
  ["wait", "W", '"Wait"'],
];

/** 実際には Wait 退避が起きないため、図上で Wait 点線エッジを描かないステージ。 */
const DIAGRAM_NO_WAIT_STAGES: ReadonlySet<string> = new Set([
  "spec-writer",
  "kanban-sync",
  "advance-parent",
]);

const nodeIndex = (status: KanbanStatus): number =>
  DIAGRAM_NODES.findIndex(([v]) => v === status.getValue());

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
    this.getRulesForStage(stage);
    return KanbanStatus.InProgress;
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
    const matched = trustedOk.find(
      (r) =>
        input.currentStatus !== null &&
        r.from.some((f) => f.equals(input.currentStatus)),
    );
    if (!matched)
      return result("skipped_unmatched", trustedOk[0] ?? null, null);
    const guard = matched.guard.getValue();
    const guardOk =
      guard === "none" ||
      (input.satisfiedGuards ?? []).some((g) => g.getValue() === guard);
    return guardOk
      ? result("accepted", matched, matched.to)
      : result("escalate_wait", matched, matched.onFailure);
  }

  assertValidTransition(
    stage: string,
    from: KanbanStatus,
    to: KanbanStatus,
  ): StateTransitionRuleDto {
    const rule = STATE_TRANSITIONS.find(
      (r) =>
        r.stage.getValue() === stage &&
        r.from.some((f) => f.equals(from)) &&
        (r.to.equals(to) || r.onFailure.equals(to)),
    );
    if (!rule) {
      throw new Error(
        `状態遷移表にない遷移です: ${stage} ${from.getValue()} -> ${to.getValue()}`,
      );
    }
    return rule;
  }

  renderReadmeStateDiagramMermaid(): string {
    const solid = new Map<string, Set<string>>();
    const dotted = new Map<string, Set<string>>();
    const add = (
      map: Map<string, Set<string>>,
      from: KanbanStatus,
      to: KanbanStatus,
      stage: string,
    ) => {
      const key = `${nodeIndex(from)}:${nodeIndex(to)}`;
      const set = map.get(key) ?? new Set<string>();
      set.add(stage);
      map.set(key, set);
    };
    for (const r of STATE_TRANSITIONS) {
      for (const f of r.from) {
        add(solid, f, r.to, r.stage.getValue());
        if (
          !f.equals(r.onFailure) &&
          !DIAGRAM_NO_WAIT_STAGES.has(r.stage.getValue())
        ) {
          add(dotted, f, r.onFailure, r.stage.getValue());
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
      const stages = [...(map.get(key) ?? [])].sort().join("<br/>");
      return `    ${DIAGRAM_NODES[fi]?.[1]} ${arrow}|"${stages}"| ${DIAGRAM_NODES[ti]?.[1]}`;
    };
    const lines = [
      "```mermaid",
      "flowchart LR",
      ...DIAGRAM_NODES.map(([, id, label]) => `    ${id}[${label}]`),
      ...sortedKeys(solid).map((k) => edge(solid, k, "-->")),
      ...sortedKeys(dotted).map((k) => edge(dotted, k, "-.->")),
      "```",
    ];
    return lines.join("\n");
  }
}
