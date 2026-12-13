import type {
  EvaluateGateContextDto,
  EvaluateGateLatestStateDto,
  EvaluateGateResultDto,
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
}
