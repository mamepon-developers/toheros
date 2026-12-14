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

type DecisionGateCheck =
  | { readonly kind: "proceed" }
  | {
      readonly kind: "wait";
      readonly reason: string;
      readonly waitReason: vo.TextVo | null;
    }
  | { readonly kind: "failed"; readonly reason: string };

function inspectDecisionArtifact(
  decisionResultPath: string,
  env: NodeJS.ProcessEnv,
): DecisionGateCheck {
  const decideJob = (env.STAGE_DECIDE_JOB_RESULT ?? "").trim();
  if (existsSync(decisionResultPath)) {
    let raw: Rec;
    try {
      raw = JSON.parse(readFileSync(decisionResultPath, "utf8")) as Rec;
    } catch (err) {
      return {
        kind: "failed",
        reason: `Failed to parse decision-result.json: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    if (str(raw.outcome) === "wait") {
      const dec = (raw.decision ?? {}) as Rec,
        waitReasonStr = str(raw.waitReason);
      return {
        kind: "wait",
        reason: str(dec.reason) || "Escalated to Wait by decision stage.",
        waitReason: waitReasonStr ? new vo.TextVo(waitReasonStr) : null,
      };
    }
    return { kind: "proceed" };
  }
  if (decideJob && decideJob !== "success" && decideJob !== "skipped") {
    return {
      kind: "failed",
      reason: `Decide job completed with status "${decideJob}".`,
    };
  }
  return { kind: "proceed" };
}

/** implement-apply 向けに Decide 成果物（wait 退避 / ジョブ失敗）を判定する。proceed 時は null。 */
export function resolveImplementApplyDecision(
  context: dto.ImplementStageContextDto,
  prepared: dto.ImplementPrepareDto,
  decisionResultPath: string,
  env: NodeJS.ProcessEnv,
): dto.ImplementApplyStageInputDto | null {
  const res = inspectDecisionArtifact(decisionResultPath, env);
  if (res.kind === "proceed") return null;
  if (res.kind === "failed") {
    return {
      context,
      prepared,
      thought: null,
      thinkFailedReason: new vo.TextVo(res.reason),
    };
  }
  return {
    context,
    prepared: {
      ...prepared,
      outcome: vo.ImplementPrepareOutcomeVo.EscalatedWait,
      escalationReason: new vo.TextVo(res.reason),
      escalationStatus: vo.KanbanStatus.Wait,
      escalationWaitReason: res.waitReason,
    },
    thought: null,
  };
}

/** revise-pr-apply 向けに Decide 成果物（wait 退避 / ジョブ失敗）を判定する。proceed 時は null。 */
export function resolveRevisePrApplyDecision(
  context: dto.RevisePrContextDto,
  prepared: dto.RevisePrPrepareDto,
  decisionResultPath: string,
  env: NodeJS.ProcessEnv,
): dto.RevisePrApplyStageInputDto | null {
  const res = inspectDecisionArtifact(decisionResultPath, env);
  if (res.kind === "proceed") return null;
  if (res.kind === "failed") {
    return {
      context,
      prepared,
      patch: null,
      thinkFailedReason: new vo.TextVo(res.reason),
    };
  }
  const formatted = getMessages(
    context.config.locale.getValue(),
  ).reviseHoldWaitReason(
    context.pullRequest.pullRequestNumber.getValue(),
    res.reason,
  );
  return {
    context,
    prepared: {
      ...prepared,
      outcome: vo.RevisePrPrepareOutcomeVo.EscalatedWait,
      escalationReason: new vo.TextVo(formatted),
      escalationWaitReason: res.waitReason,
    },
    patch: null,
  };
}
