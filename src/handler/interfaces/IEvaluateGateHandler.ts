import type {
  EvaluateGateContextDto,
  EvaluateGateLatestStateDto,
  EvaluateGateResultDto,
  EvaluateGateThinkResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

/** 外部書き込み直前に PR / 紐付き Issue の最新状態を取得できるコンテキスト（未指定なら再検証しない）。 */
export type EvaluateGateReloadableContext = EvaluateGateContextDto & {
  readonly reloadLatestState?: () => Promise<EvaluateGateLatestStateDto>;
};

export interface IEvaluateGateHandler {
  handle(
    context: EvaluateGateReloadableContext,
  ): Promise<LogicResult<EvaluateGateResultDto>>;
  /** 品質ゲート + Claude 評価のみ（書き込みなし）。評価対象外は data=null。 */
  think(
    context: EvaluateGateReloadableContext,
  ): Promise<LogicResult<EvaluateGateThinkResultDto | null>>;
  /** Think 結果 artifact を検証して書き込みのみ行う（リポジトリコードは実行しない）。 */
  apply(
    context: EvaluateGateReloadableContext,
    artifact: unknown,
  ): Promise<LogicResult<EvaluateGateResultDto>>;
}
