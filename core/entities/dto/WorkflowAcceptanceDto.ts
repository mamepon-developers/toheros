import type { TextVo, TransitionEvaluationOutcomeVo } from "../vo/index.ts";

/** 起動受付の事前判定結果。`lockKey` は同一 Issue 系列の直列化キー（空文字にならない）。 */
export interface WorkflowAcceptanceDto {
  readonly lockKey: TextVo;
  readonly outcome: TransitionEvaluationOutcomeVo;
}
