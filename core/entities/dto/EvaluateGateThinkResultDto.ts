import { ErrorCode, fail, type LogicResult, ok } from "../errors/index.ts";
import {
  CommitSha,
  CountVo,
  EVALUATE_GATE_VERDICTS,
  type EvaluateGateVerdict,
  EvaluateGateVerdictVo,
  FlagVo,
  type Nullable,
  PullRequestNumber,
  RISK_LEVEL_VALUES,
  RiskImpact,
  type RiskLevelValue,
  RiskSeverity,
  TextVo,
  VERSION_BUMP_VALUES,
  VersionBumpVo,
} from "../vo/index.ts";

import {
  type DecisionItemDto,
  parseDecisionItems,
  serializeDecisionItems,
} from "./ClaudeResponseDto.ts";

export const EVALUATE_GATE_THINK_RESULT_SCHEMA_VERSION = 1;

/** Think が報告する品質ゲート結果（失敗時は failureDetail に内容を保持）。 */
export interface EvaluateGateQualityGateResultDto {
  readonly passed: FlagVo;
  readonly failureDetail: TextVo;
}

/** Think が報告する Gate 2 監査詳細（Apply での理由コメント投稿・リスク/バージョン同期用）。 */
export interface EvaluateGateAuditSummaryDto {
  readonly impact: RiskImpact;
  readonly severity: RiskSeverity;
  readonly specAligned: FlagVo;
  readonly hardPassed: FlagVo;
  readonly changedFilesCount: CountVo;
  readonly totalLinesChanged: CountVo;
  readonly changedFiles: readonly TextVo[];
  readonly violations: readonly TextVo[];
  readonly aiReason: TextVo;
  readonly keepRiskLabels: FlagVo;
  readonly versionBump?: Nullable<VersionBumpVo>;
  readonly decisionItems?: readonly DecisionItemDto[];
  readonly metaPathViolations?: readonly TextVo[];
}

/** review-gate Think から Apply へ渡す結果 artifact。 */
export interface EvaluateGateThinkResultDto {
  readonly prNumber: PullRequestNumber;
  readonly headSha: CommitSha;
  readonly qualityGate: EvaluateGateQualityGateResultDto;
  readonly verdict: EvaluateGateVerdictVo;
  readonly audit?: Nullable<EvaluateGateAuditSummaryDto>;
}

/** Apply 側の期待値（束縛対象）。 */
export interface EvaluateGateThinkResultExpectation {
  readonly prNumber: PullRequestNumber;
  readonly headSha: CommitSha;
}

/** 検証結果。stale の場合は書き込みを許可せず非破壊終了を示す（result は null）。 */
export interface EvaluateGateThinkVerificationDto {
  readonly stale: FlagVo;
  readonly reason: TextVo;
  readonly result: Nullable<EvaluateGateThinkResultDto>;
}

/** Serializes into plain JSON for artifact storage. */
export function serializeEvaluateGateThinkResult(
  dto: EvaluateGateThinkResultDto,
): string {
  return JSON.stringify({
    schemaVersion: EVALUATE_GATE_THINK_RESULT_SCHEMA_VERSION,
    prNumber: dto.prNumber.getValue(),
    headSha: dto.headSha.getValue(),
    qualityGate: {
      passed: dto.qualityGate.passed.getValue(),
      failureDetail: dto.qualityGate.failureDetail.getValue(),
    },
    verdict: dto.verdict.getValue(),
    ...(dto.audit
      ? {
          audit: {
            impact: dto.audit.impact.getValue(),
            severity: dto.audit.severity.getValue(),
            specAligned: dto.audit.specAligned.getValue(),
            hardPassed: dto.audit.hardPassed.getValue(),
            changedFilesCount: dto.audit.changedFilesCount.getValue(),
            totalLinesChanged: dto.audit.totalLinesChanged.getValue(),
            changedFiles: dto.audit.changedFiles.map((f) => f.getValue()),
            violations: dto.audit.violations.map((v) => v.getValue()),
            aiReason: dto.audit.aiReason.getValue(),
            keepRiskLabels: dto.audit.keepRiskLabels.getValue(),
            versionBump: dto.audit.versionBump
              ? dto.audit.versionBump.getValue()
              : null,
            ...(dto.audit.decisionItems && dto.audit.decisionItems.length > 0
              ? {
                  decisionItems: serializeDecisionItems(
                    dto.audit.decisionItems,
                  ),
                }
              : {}),
            ...(dto.audit.metaPathViolations &&
            dto.audit.metaPathViolations.length > 0
              ? {
                  metaPathViolations: dto.audit.metaPathViolations.map((v) =>
                    v.getValue(),
                  ),
                }
              : {}),
          },
        }
      : {}),
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  return Object.keys(record).every((key) => keys.includes(key));
}

/** 信頼できない JSON を検証し、VO で構成された DTO へ変換する（未知フィールド・型違い・欠落を拒否）。 */
export function parseEvaluateGateThinkResult(
  input: unknown,
): LogicResult<EvaluateGateThinkResultDto> {
  const invalid = (reason: string) =>
    fail<EvaluateGateThinkResultDto>(
      ErrorCode.ValidationError,
      `EvaluateGateThinkResult: ${reason}`,
    );
  if (!isRecord(input)) return invalid("object expected");
  if (
    !hasOnlyKeys(input, [
      "schemaVersion",
      "prNumber",
      "headSha",
      "qualityGate",
      "verdict",
      "audit",
    ])
  )
    return invalid("unknown field");
  if (input.schemaVersion !== EVALUATE_GATE_THINK_RESULT_SCHEMA_VERSION)
    return invalid("unsupported schemaVersion");
  const prNumber =
    typeof input.prNumber === "number"
      ? new PullRequestNumber(input.prNumber)
      : null;
  if (prNumber === null || !prNumber.isValid())
    return invalid("invalid prNumber");
  const headSha =
    typeof input.headSha === "string" ? CommitSha.of(input.headSha) : null;
  if (headSha === null || !headSha.isValid()) return invalid("invalid headSha");
  const gate = input.qualityGate;
  if (
    !isRecord(gate) ||
    !hasOnlyKeys(gate, ["passed", "failureDetail"]) ||
    typeof gate.passed !== "boolean" ||
    typeof gate.failureDetail !== "string"
  )
    return invalid("invalid qualityGate");
  if (!gate.passed && gate.failureDetail.length === 0)
    return invalid("failureDetail required when quality gate failed");
  if (
    typeof input.verdict !== "string" ||
    !(EVALUATE_GATE_VERDICTS as readonly string[]).includes(input.verdict)
  )
    return invalid("invalid verdict");
  let audit: EvaluateGateAuditSummaryDto | null = null;
  if (input.audit !== undefined && input.audit !== null) {
    const a = input.audit;
    if (
      !isRecord(a) ||
      !hasOnlyKeys(a, [
        "impact",
        "severity",
        "specAligned",
        "hardPassed",
        "changedFilesCount",
        "totalLinesChanged",
        "changedFiles",
        "violations",
        "aiReason",
        "keepRiskLabels",
        "versionBump",
        "decisionItems",
        "metaPathViolations",
      ])
    )
      return invalid("invalid audit");
    const isRisk = (v: unknown): v is RiskLevelValue =>
      typeof v === "string" &&
      (RISK_LEVEL_VALUES as readonly string[]).includes(v);
    const isNonNegInt = (v: unknown): v is number =>
      typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
    const isStrArr = (v: unknown): v is readonly string[] =>
      Array.isArray(v) && v.every((x) => typeof x === "string");
    if (
      !isRisk(a.impact) ||
      !isRisk(a.severity) ||
      typeof a.specAligned !== "boolean" ||
      typeof a.hardPassed !== "boolean" ||
      !isNonNegInt(a.changedFilesCount) ||
      !isNonNegInt(a.totalLinesChanged) ||
      !isStrArr(a.changedFiles) ||
      !isStrArr(a.violations) ||
      typeof a.aiReason !== "string" ||
      typeof a.keepRiskLabels !== "boolean"
    )
      return invalid("invalid audit field");
    let versionBump: VersionBumpVo | null = null;
    if (a.versionBump !== undefined && a.versionBump !== null) {
      if (
        typeof a.versionBump !== "string" ||
        !(VERSION_BUMP_VALUES as readonly string[]).includes(a.versionBump)
      )
        return invalid("invalid audit.versionBump");
      versionBump = VersionBumpVo.fromValue(a.versionBump);
    }
    if (
      a.decisionItems !== undefined &&
      a.decisionItems !== null &&
      !Array.isArray(a.decisionItems)
    )
      return invalid("invalid audit.decisionItems");
    if (
      a.metaPathViolations !== undefined &&
      a.metaPathViolations !== null &&
      !isStrArr(a.metaPathViolations)
    )
      return invalid("invalid audit.metaPathViolations");
    const decisionItems = parseDecisionItems(a.decisionItems),
      metaPathViolations = Array.isArray(a.metaPathViolations)
        ? a.metaPathViolations.map((v) => new TextVo(v))
        : [];
    audit = {
      impact: new RiskImpact(a.impact),
      severity: new RiskSeverity(a.severity),
      specAligned: new FlagVo(a.specAligned),
      hardPassed: new FlagVo(a.hardPassed),
      changedFilesCount: new CountVo(a.changedFilesCount),
      totalLinesChanged: new CountVo(a.totalLinesChanged),
      changedFiles: a.changedFiles.map((f) => new TextVo(f)),
      violations: a.violations.map((v) => new TextVo(v)),
      aiReason: new TextVo(a.aiReason),
      keepRiskLabels: new FlagVo(a.keepRiskLabels),
      versionBump,
      ...(decisionItems.length > 0 ? { decisionItems } : {}),
      ...(metaPathViolations.length > 0 ? { metaPathViolations } : {}),
    };
  }
  return ok(ErrorCode.Success, {
    prNumber,
    headSha,
    qualityGate: {
      passed: new FlagVo(gate.passed),
      failureDetail: new TextVo(gate.failureDetail),
    },
    verdict: new EvaluateGateVerdictVo(input.verdict as EvaluateGateVerdict),
    ...(audit ? { audit } : {}),
  });
}
