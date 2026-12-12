import { injectable } from "inversify";
import { STATE_TRANSITIONS } from "../../../core/entities/constants/index.ts";
import type {
  StateTransitionRuleDto,
  TransitionEvaluationResultDto,
} from "../../../core/entities/dto/index.ts";
import {
  type KanbanStatus,
  TextVo,
  TransitionEvaluationOutcomeVo,
} from "../../../core/entities/vo/index.ts";
import type {
  EvaluateTransitionInput,
  IStateTransitionLogic,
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
  ["project", "PRJ", '"Project"'],
  ["backlog", "B", '"Backlog"'],
  ["ready", "RD", '"Ready"'],
  ["inprogress", "IP", '"InProgress"'],
  ["inreview", "IR", '"InReview"'],
  ["release", "REL", '"Release"'],
  ["done", "DN", '"Done"'],
  ["wait", "W", '"Wait"'],
];

const nodeIndex = (status: KanbanStatus): number =>
  DIAGRAM_NODES.findIndex(([v]) => v === status.getValue());

@injectable()
export class StateTransitionLogic implements IStateTransitionLogic {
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
        if (!f.equals(r.onFailure)) {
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
