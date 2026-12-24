import { REVISION_SUMMARY_COMMENT_MARKER } from "../../../../core/entities/constants/index.ts";
import type * as dto from "../../../../core/entities/dto/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import type { RevisePrReloadableContext } from "../../../handler/interfaces/IRevisePrHandler.ts";

/** 自 App または認可 Bot が投稿した修正サマリーコメントの件数を数える（純関数）。 */
export function countPriorRevisionComments(
  comments: readonly dto.ClientIssueCommentDto[],
  selfApp: dto.ClientAppIdentityDto | null,
): number {
  const selfId = selfApp?.id?.getValue(),
    selfSlug = selfApp?.slug?.getValue().toLowerCase() ?? "";
  return comments.filter((c) => {
    if (!(c.body?.getValue() ?? "").includes(REVISION_SUMMARY_COMMENT_MARKER))
      return false;
    const app = c.performedViaApp,
      appId = app?.id?.getValue(),
      appSlug = app?.slug?.getValue().toLowerCase() ?? "";
    if (
      (appId !== undefined && selfId !== undefined && appId === selfId) ||
      (Boolean(appSlug) && Boolean(selfSlug) && appSlug === selfSlug)
    ) {
      return true;
    }
    const login = (c.user?.login?.getValue() ?? "").trim().toLowerCase(),
      type = (c.user?.type?.getValue() ?? "").trim().toLowerCase();
    return type === "bot" || login.endsWith("[bot]");
  }).length;
}

/** 返信対象スレッド解決に使う対象レビュー ID を解決する（純関数）。CI 失敗契機かつ対象レビュー指定なしの場合は null。 */
export function resolveTargetReviewId(
  context: dto.RevisePrContextDto,
  isBotLogin: (
    login?: vo.TextVo | null,
    type?: vo.ClientActorTypeVo | null,
  ) => boolean,
): vo.CountVo | null {
  if (context.isCiFailureTrigger?.getValue() && !context.targetReviewId)
    return null;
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
    prDraft: pr.draft?.getValue() ?? false,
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
    failedCheckRuns: (c.failedCheckRuns ?? []).map((f) => ({
      name: f.name.getValue(),
      conclusion: f.conclusion.getValue(),
      detailsUrl: f.detailsUrl?.getValue() ?? null,
      summary: f.summary.getValue(),
    })),
    isCiFailureTrigger: c.isCiFailureTrigger?.getValue() ?? false,
    priorRevisionCount: c.priorRevisionCount?.getValue() ?? 0,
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

/** コンテキスト成果物 JSON から失敗 Check Run 要約一覧を復元する（純関数）。 */
export function parseFailedCheckRuns(
  raw: unknown,
): readonly dto.ClientFailedCheckRunDto[] {
  if (!Array.isArray(raw)) return [];
  const out: dto.ClientFailedCheckRunDto[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>,
      name = str(rec.name).trim();
    if (!name) continue;
    const detailsUrl = str(rec.detailsUrl).trim();
    out.push({
      name: new vo.TextVo(name),
      conclusion: new vo.TextVo(str(rec.conclusion).trim() || "failure"),
      detailsUrl: detailsUrl ? new vo.TextVo(detailsUrl) : null,
      summary: new vo.TextVo(str(rec.summary)),
    });
  }
  return out;
}

/** CI 失敗契機でスキップ確定時（自身実行・PR 未存在等）の空コンテキストを構築する（純関数）。 */
export function buildSkippedCiRevisePrContext(
  repo: vo.RepositorySlug,
  config: dto.ToherosConfigDto,
  commitAuthor: vo.GitAuthorVo,
  runUrl: string,
  artifactDir?: string,
): dto.RevisePrContextDto {
  const main = new vo.BranchName("main");
  return {
    pullRequest: {
      repository: repo,
      pullRequestNumber: new vo.PullRequestNumber(0),
      linkedIssueNumber: null,
      headBranch: main,
      baseBranch: main,
      title: new vo.TextVo(""),
      body: new vo.BodyVo(""),
      labels: [],
    },
    prState: vo.ItemStateVo.Closed,
    linkedIssue: null,
    linkedIssueComments: [],
    config,
    reviews: [],
    inlineComments: [],
    targetReviewId: null,
    failedCheckRuns: [],
    isCiFailureTrigger: new vo.FlagVo(true),
    priorRevisionCount: new vo.CountVo(0),
    commitAuthor,
    runUrl: new vo.TextVo(runUrl),
    artifactDir: artifactDir ? new vo.TextVo(artifactDir) : undefined,
  };
}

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
