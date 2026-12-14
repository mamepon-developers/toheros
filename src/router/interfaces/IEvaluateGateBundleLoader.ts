import type { EvaluateGateThinkResultDto } from "../../../core/entities/dto/index.ts";
import type { EvaluateGateReloadableContext } from "../../handler/interfaces/IEvaluateGateHandler.ts";

/** evaluate-gate-apply ステージへの入力（検証前の生 artifact を含む）。 */
export interface EvaluateGateApplyStageInput {
  readonly context: EvaluateGateReloadableContext;
  readonly artifact: unknown;
}

export interface IEvaluateGateBundleLoader {
  /** resolve-lock（target-stage: review-gate）で Think / Apply 共有のコンテキスト JSON を書き出す。 */
  persistContextBundle(): Promise<void>;
  /** evaluate-gate-think 用のコンテキストを成果物 JSON から復元する（外部 API 呼び出しなし）。 */
  loadThinkInput(): Promise<EvaluateGateReloadableContext>;
  /** evaluate-gate-think の結果（PR 番号・head SHA 束縛済み DTO）を成果物 JSON として書き出す。 */
  persistThinkResult(result: EvaluateGateThinkResultDto): void;
  /** evaluate-gate-apply 用に最新 PR head SHA 付きコンテキストと未検証 Think artifact を読み込む。 */
  loadApplyInput(): Promise<EvaluateGateApplyStageInput>;
}
