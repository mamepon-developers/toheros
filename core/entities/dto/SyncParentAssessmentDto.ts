import type { RiskImpact, RiskSeverity, VersionBumpVo } from "../vo/index.ts";

/** 親 Issue から解決したリスク評価とバージョン影響度。null は未設定。 */
export interface SyncParentAssessmentDto {
  readonly impact: RiskImpact | null;
  readonly severity: RiskSeverity | null;
  readonly versionBump: VersionBumpVo | null;
}
