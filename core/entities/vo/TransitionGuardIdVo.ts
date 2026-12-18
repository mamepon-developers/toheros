import { ValueObject } from "./ValueObject.ts";

export const TRANSITION_GUARD_ID_VALUES = [
  "none",
  "ai_label_present",
  "ready_label_present",
  "risk_matrix_allowed",
  "acceptance_criteria_satisfied",
  "review_gate_passed",
  "gate3_passed",
  "all_children_done",
] as const;
export type TransitionGuardIdValue =
  (typeof TRANSITION_GUARD_ID_VALUES)[number];

/** 遷移の追加条件（ガード）の識別子。`none` は無条件。 */
export class TransitionGuardIdVo extends ValueObject<TransitionGuardIdValue> {
  protected validator(value: TransitionGuardIdValue): boolean {
    return (TRANSITION_GUARD_ID_VALUES as readonly string[]).includes(value);
  }
}

export const TRANSITION_EVALUATION_OUTCOME_VALUES = [
  "accepted",
  "skipped_unmatched",
  "skipped_untrusted",
  "escalate_wait",
] as const;
export type TransitionEvaluationOutcomeValue =
  (typeof TRANSITION_EVALUATION_OUTCOME_VALUES)[number];

/** 受付照合の結果種別。 */
export class TransitionEvaluationOutcomeVo extends ValueObject<TransitionEvaluationOutcomeValue> {
  protected validator(value: TransitionEvaluationOutcomeValue): boolean {
    return (TRANSITION_EVALUATION_OUTCOME_VALUES as readonly string[]).includes(
      value,
    );
  }
}
