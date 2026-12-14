import type * as dto from "../../../../core/entities/dto/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import type { RevisePrReloadableContext } from "../../../handler/interfaces/IRevisePrHandler.ts";

/** 返信対象スレッド解決に使う対象レビュー ID を解決する（純関数）。 */
export function resolveTargetReviewId(
  context: dto.RevisePrContextDto,
  isBotLogin: (
    login?: vo.TextVo | null,
    type?: vo.ClientActorTypeVo | null,
  ) => boolean,
): vo.CountVo | null {
  const targetRev =
    (context.targetReviewId
      ? context.reviews.find((r) => r.id.equals(context.targetReviewId))
      : undefined) ??
    context.reviews
      .filter(
        (r) =>
          r.state?.equals(vo.PullRequestReviewStateVo.ChangesRequested) &&
          !isBotLogin(r.user?.login, r.user?.type),
      )
      .at(-1);
  return targetRev?.id ?? context.targetReviewId ?? null;
}

/** 直行 Apply 用に revise-pr のコンテキスト成果物 JSON を直列化する（純関数）。 */
export function serializeRevisePrBundle(
  c: dto.RevisePrContextDto & RevisePrReloadableContext,
  p: dto.RevisePrPrepareDto,
): string {
  const { pullRequest: pr, linkedIssue: li } = c;
  return vo.stringifyWithVo({
    outcome: p.outcome.getValue(),
    repository: pr.repository.getValue(),
    prNumber: pr.pullRequestNumber.getValue(),
    prState: c.prState.getValue(),
    headRef: pr.headBranch.getValue(),
    baseRef: pr.baseBranch.getValue(),
    prTitle: pr.title.getValue(),
    prBody: pr.body.getValue(),
    prLabels: pr.labels.map((l) => l.getValue()),
    linkedIssue: li
      ? {
          issueNumber: li.issueNumber.getValue(),
          state: li.state.getValue(),
          title: li.title.getValue(),
          body: li.body.getValue(),
          labels: li.labels.map((l) => l.getValue()),
        }
      : null,
    linkedIssueComments: c.linkedIssueComments ?? [],
    config: c.config,
    reviews: c.reviews,
    inlineComments: c.inlineComments,
    targetReviewId: c.targetReviewId?.getValue() ?? null,
    commitAuthor: c.commitAuthor ?? null,
    runUrl: c.runUrl?.getValue() ?? null,
    iteration: p.iteration.getValue(),
    maxIterations: p.maxIterations.getValue(),
    feedbackMarkdown: p.feedbackMarkdown.getValue(),
    headSha: p.expectedRemote?.getValue() ?? null,
    escalationReason: p.escalationReason?.getValue() ?? null,
  });
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const cnt = (v: unknown): vo.CountVo => {
  const n = Number(v ?? 0);
  return new vo.CountVo(Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0);
};

/** コンテキスト成果物 JSON から revise-pr の prepare 結果を復元する（純関数）。 */
export function parseRevisePrPrepared(
  raw: Record<string, unknown>,
): dto.RevisePrPrepareDto {
  return {
    outcome:
      raw.outcome === "escalated_wait"
        ? vo.RevisePrPrepareOutcomeVo.EscalatedWait
        : raw.outcome === "skipped"
          ? vo.RevisePrPrepareOutcomeVo.Skipped
          : vo.RevisePrPrepareOutcomeVo.Ready,
    iteration: cnt(raw.iteration ?? 1),
    maxIterations: cnt(raw.maxIterations ?? 3),
    feedbackMarkdown: new vo.TextVo(str(raw.feedbackMarkdown)),
    expectedRemote:
      typeof raw.headSha === "string" && raw.headSha
        ? vo.CommitSha.of(raw.headSha)
        : null,
    contextJson: new vo.TextVo(JSON.stringify(raw)),
    escalationReason:
      typeof raw.escalationReason === "string"
        ? new vo.TextVo(raw.escalationReason)
        : null,
  };
}
