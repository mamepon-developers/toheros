import type { FlagVo, RiskImpact, RiskSeverity, TextVo } from "../vo/index.ts";

/** レイヤー 3（Decision）: 仕様作成後の判定結果。 */
export interface SpecDecisionDto {
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly needsHumanDecision: FlagVo;
  readonly reason: TextVo;
}

/** レイヤー 3（Decision）: 実装結果の判定結果。 */
export interface ImplementDecisionDto {
  readonly proceed: FlagVo;
  readonly needsHumanDecision: FlagVo;
  readonly reason: TextVo;
}

/** レイヤー 3（Decision）: PR 修正結果の判定結果。 */
export interface ReviseDecisionDto {
  readonly proceed: FlagVo;
  readonly needsHumanDecision: FlagVo;
  readonly reason: TextVo;
}
