import type {
  KanbanStatus,
  TextVo,
  TransitionEvaluationOutcomeVo,
} from "../vo/index.ts";

/** `evaluateTransition` の結果。skipped 系では stage 等が null / 空になる。 */
export interface TransitionEvaluationResultDto {
  readonly outcome: TransitionEvaluationOutcomeVo;
  readonly stage: TextVo | null;
  readonly expectedFrom: readonly KanbanStatus[];
  readonly to: KanbanStatus | null;
}
