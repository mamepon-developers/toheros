import type * as dto from "../../../../core/entities/dto/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import type {
  PromoteReleaseContextDto,
  PromoteReleaseReloadableContext,
} from "../../../handler/interfaces/IPromoteReleaseHandler.ts";

type Ctx = PromoteReleaseContextDto & PromoteReleaseReloadableContext;
type Rec = Record<string, unknown>;
const str = (v: unknown, fb = ""): string => (typeof v === "string" ? v : fb);

/** 成果物 JSON から promote-release の Prepare 結果を復元する。 */
export const parsePromoteReleasePrepared = (
  raw: Rec,
): dto.PromoteReleasePrepareDto => {
  return {
    outcome:
      raw.outcome === "ready_direct"
        ? vo.PromoteReleasePrepareOutcomeVo.ReadyDirect
        : raw.outcome === "escalated_wait"
          ? vo.PromoteReleasePrepareOutcomeVo.EscalatedWait
          : raw.outcome === "skipped"
            ? vo.PromoteReleasePrepareOutcomeVo.Skipped
            : vo.PromoteReleasePrepareOutcomeVo.Ready,
    directMergeError: new vo.TextVo(str(raw.directMergeError)),
    rebaseClean: new vo.FlagVo(Boolean(raw.rebaseClean)),
    conflictedFiles: Array.isArray(raw.conflictedFiles)
      ? raw.conflictedFiles
          .filter((f): f is string => typeof f === "string")
          .map((f) => new vo.TextVo(f))
      : [],
    baseSha:
      typeof raw.baseSha === "string" && raw.baseSha
        ? vo.CommitSha.of(raw.baseSha)
        : null,
    expectedRemote:
      typeof raw.headSha === "string" && raw.headSha
        ? vo.CommitSha.of(raw.headSha)
        : null,
    result: null,
    contextJson: new vo.TextVo(JSON.stringify(raw)),
    escalationReason:
      typeof raw.escalationReason === "string"
        ? new vo.TextVo(raw.escalationReason)
        : null,
  };
};

/** 直行 Apply 用のコンテキスト成果物 JSON を組み立てる。 */
export const serializePromoteReleaseBundle = (
  c: Ctx,
  p: dto.PromoteReleasePrepareDto,
): string => {
  const { pullRequest: pr, linkedIssue, config } = c;
  return vo.stringifyWithVo({
    outcome: p.outcome.getValue(),
    repository: pr.repository.getValue(),
    prNumber: pr.pullRequestNumber.getValue(),
    prState: c.prState.getValue(),
    baseRef: pr.baseBranch.getValue(),
    headRef: pr.headBranch.getValue(),
    prTitle: pr.title.getValue(),
    prBody: pr.body.getValue(),
    prLabels: pr.labels.map((l) => l.getValue()),
    prDraft: pr.draft?.getValue() ?? false,
    linkedIssue: linkedIssue
      ? {
          issueNumber: linkedIssue.issueNumber.getValue(),
          state: linkedIssue.state.getValue(),
          title: linkedIssue.title.getValue(),
          body: linkedIssue.body.getValue(),
          labels: linkedIssue.labels.map((l) => l.getValue()),
        }
      : null,
    config,
    defaultBranch: c.defaultBranch.getValue(),
    mergeable: c.mergeable ?? null,
    mergeableState: c.mergeableState ?? null,
    prMerged: c.prMerged ?? null,
    headCiState: c.headCiState ?? null,
    commitAuthor: c.commitAuthor ?? null,
    runUrl: c.runUrl ?? null,
    directMergeError: p.directMergeError.getValue(),
    rebaseClean: p.rebaseClean.getValue(),
    conflictedFiles: p.conflictedFiles.map((f) => f.getValue()),
    baseSha: p.baseSha?.getValue() ?? null,
    headSha: p.expectedRemote?.getValue() ?? null,
    escalationReason: p.escalationReason?.getValue() ?? null,
  });
};
