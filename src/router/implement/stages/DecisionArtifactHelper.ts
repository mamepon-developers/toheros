import { existsSync, readFileSync } from "node:fs";
import { getMessages } from "../../../../core/entities/constants/index.ts";
import type * as dto from "../../../../core/entities/dto/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import type { ImplementContextDto } from "../../../handler/interfaces/IImplementHandler.ts";

/** 直行 Apply 用に implement のコンテキスト成果物 JSON を直列化する（純関数）。 */
export function serializeImplementBundle(
  ctx: ImplementContextDto,
  p: dto.ImplementPrepareDto,
): string {
  const { state, title, body, labels } = ctx.issue;
  return vo.stringifyWithVo({
    outcome: p.outcome,
    lockKey: p.lockKey,
    repository: ctx.issue.repository,
    issueNumber: ctx.issue.issueNumber,
    baseBranch: p.baseBranch ?? null,
    workingBranch: p.workingBranch ?? null,
    isProjectBranch: p.isProjectBranch,
    baseSha: p.baseSha ?? null,
    expectedRemote: p.expectedRemote ?? null,
    pullRequestNumber: p.pullRequestNumber ?? null,
    currentIssueBody: p.currentIssueBody,
    resumeDiff: p.resumeDiff,
    fileBundle: p.fileBundle ?? new vo.TextVo(""),
    resume: null,
    issue: { state, title, body, labels },
    config: ctx.config,
    defaultBranch: ctx.defaultBranch,
    parentIssueNumber: ctx.parentIssueNumber ?? null,
    issueComments: ctx.issueComments ?? [],
    commitAuthor: ctx.commitAuthor ?? null,
    runUrl: ctx.runUrl ?? null,
    escalationReason: p.escalationReason ?? null,
    escalationStatus: p.escalationStatus ?? null,
  });
}

type Rec = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const RISK_MAP: Record<string, vo.RiskLevelValue | undefined> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

type ProceedRiskOverlay = Pick<
  dto.ImplementPrepareDto,
  | "decidedImpact"
  | "decidedSeverity"
  | "decidedRiskReason"
  | "decidedCandidatePaths"
>;

const parseRiskOpt = (v: unknown): vo.RiskLevelValue | null | false =>
  v === undefined || v === null || v === ""
    ? null
    : typeof v === "string"
      ? (RISK_MAP[v.trim().toLowerCase()] ?? false)
      : false;

type DecisionGateCheck =
  | { readonly kind: "proceed"; readonly risk: ProceedRiskOverlay }
  | {
      readonly kind: "wait";
      readonly reason: string;
      readonly waitReason: vo.TextVo | null;
    }
  | { readonly kind: "failed"; readonly reason: string };

function inspectDecisionArtifact(
  path: string,
  env: NodeJS.ProcessEnv,
): DecisionGateCheck {
  if (!existsSync(path)) {
    const job = (env.STAGE_DECIDE_JOB_RESULT ?? "").trim();
    return job && job !== "success" && job !== "skipped"
      ? { kind: "failed", reason: `Decide job completed with status "${job}".` }
      : { kind: "proceed", risk: {} };
  }
  let raw: Rec;
  try {
    raw = JSON.parse(readFileSync(path, "utf8")) as Rec;
  } catch (e) {
    return {
      kind: "failed",
      reason: `Failed to parse decision-result.json: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
  const outcome = str(raw.outcome);
  const dec = (raw.decision ?? {}) as Rec;
  if (outcome === "wait") {
    const w = str(raw.waitReason);
    return {
      kind: "wait",
      reason: str(dec.reason) || "Escalated to Wait by decision stage.",
      waitReason: w ? new vo.TextVo(w) : null,
    };
  }
  if (outcome !== "proceed")
    return {
      kind: "failed",
      reason: `Invalid outcome "${outcome}" in decision-result.json.`,
    };
  if (raw.bypassed === true) return { kind: "proceed", risk: {} };
  const imp = parseRiskOpt(raw.estimatedImpact);
  const sev = parseRiskOpt(raw.estimatedSeverity);
  if (imp === false || sev === false)
    return {
      kind: "failed",
      reason: "Invalid estimatedImpact / estimatedSeverity in artifact.",
    };
  if (!imp && !sev) return { kind: "proceed", risk: {} };
  const reasonText = str(raw.deciderReason).trim() || str(dec.reason).trim();
  const rawPaths = Array.isArray(raw.candidatePaths) ? raw.candidatePaths : [];
  const decidedCandidatePaths = rawPaths
    .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    .map((p) => new vo.TextVo(p.trim()));
  return {
    kind: "proceed",
    risk: {
      decidedImpact: imp ? new vo.RiskImpact(imp) : null,
      decidedSeverity: sev ? new vo.RiskSeverity(sev) : null,
      decidedRiskReason: reasonText ? new vo.TextVo(reasonText) : null,
      decidedCandidatePaths,
    },
  };
}

type ApplyRes<E, P> = { readonly earlyExit: E | null; readonly prepared: P };
type ImplRes = ApplyRes<
  dto.ImplementApplyStageInputDto,
  dto.ImplementPrepareDto
>;
type RevRes = ApplyRes<dto.RevisePrApplyStageInputDto, dto.RevisePrPrepareDto>;

export function resolveImplementApplyDecision(
  context: dto.ImplementStageContextDto,
  prepared: dto.ImplementPrepareDto,
  path: string,
  env: NodeJS.ProcessEnv,
): ImplRes {
  const res = inspectDecisionArtifact(path, env);
  if (res.kind === "proceed")
    return { earlyExit: null, prepared: { ...prepared, ...res.risk } };
  if (res.kind === "failed") {
    const thinkFailedReason = new vo.TextVo(res.reason);
    return {
      earlyExit: { context, prepared, thought: null, thinkFailedReason },
      prepared,
    };
  }
  const escalated: dto.ImplementPrepareDto = {
    ...prepared,
    outcome: vo.ImplementPrepareOutcomeVo.EscalatedWait,
    escalationReason: new vo.TextVo(res.reason),
    escalationStatus: vo.KanbanStatus.Wait,
    escalationWaitReason: res.waitReason,
  };
  return {
    earlyExit: { context, prepared: escalated, thought: null },
    prepared: escalated,
  };
}

export function resolveRevisePrApplyDecision(
  context: dto.RevisePrContextDto,
  prepared: dto.RevisePrPrepareDto,
  path: string,
  env: NodeJS.ProcessEnv,
): RevRes {
  const res = inspectDecisionArtifact(path, env);
  if (res.kind === "proceed")
    return { earlyExit: null, prepared: { ...prepared, ...res.risk } };
  if (res.kind === "failed") {
    const thinkFailedReason = new vo.TextVo(res.reason);
    return {
      earlyExit: { context, prepared, patch: null, thinkFailedReason },
      prepared,
    };
  }
  const prNum = context.pullRequest.pullRequestNumber.getValue();
  const msg = getMessages(
    context.config.locale.getValue(),
  ).reviseHoldWaitReason(prNum, res.reason);
  const escalated: dto.RevisePrPrepareDto = {
    ...prepared,
    outcome: vo.RevisePrPrepareOutcomeVo.EscalatedWait,
    escalationReason: new vo.TextVo(msg),
    escalationWaitReason: res.waitReason,
  };
  return {
    earlyExit: { context, prepared: escalated, patch: null },
    prepared: escalated,
  };
}
