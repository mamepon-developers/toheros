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
