import { ErrorCode, fail, type LogicResult, ok } from "../errors/index.ts";
import {
  CommitSha,
  EVALUATE_GATE_VERDICTS,
  type EvaluateGateVerdict,
  EvaluateGateVerdictVo,
  FlagVo,
  type Nullable,
  PullRequestNumber,
  TextVo,
} from "../vo/index.ts";

export const EVALUATE_GATE_THINK_RESULT_SCHEMA_VERSION = 1;

/** Think が報告する品質ゲート結果（失敗時は failureDetail に内容を保持）。 */
export interface EvaluateGateQualityGateResultDto {
  readonly passed: FlagVo;
  readonly failureDetail: TextVo;
}

/** review-gate Think から Apply へ渡す結果 artifact。 */
export interface EvaluateGateThinkResultDto {
  readonly prNumber: PullRequestNumber;
  readonly headSha: CommitSha;
  readonly qualityGate: EvaluateGateQualityGateResultDto;
  readonly verdict: EvaluateGateVerdictVo;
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
  return ok(ErrorCode.Success, {
    prNumber,
    headSha,
    qualityGate: {
      passed: new FlagVo(gate.passed),
      failureDetail: new TextVo(gate.failureDetail),
    },
    verdict: new EvaluateGateVerdictVo(input.verdict as EvaluateGateVerdict),
  });
}
