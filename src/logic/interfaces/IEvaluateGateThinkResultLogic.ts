import type {
  EvaluateGateThinkResultExpectation,
  EvaluateGateThinkVerificationDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export interface IEvaluateGateThinkResultLogic {
  /**
   * 信頼できない Think 結果 artifact を検証する。
   * 不正スキーマは fail、欠落・PR 番号/head SHA 不一致は SkippedStaleState（書き込み不許可・非破壊終了）を返す。
   */
  verify(
    artifact: unknown,
    expected: EvaluateGateThinkResultExpectation,
  ): LogicResult<EvaluateGateThinkVerificationDto>;
}
