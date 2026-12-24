import { inject, injectable } from "inversify";
import {
  DEFAULT_AI_LABEL,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  LABEL_HUMAN_DECISION_REQUIRED,
  LABEL_STATUS_WAIT,
  REVISION_CHECK_RUN_NAME,
  REVISION_SUMMARY_COMMENT_MARKER,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ClientAppIdentityDto,
  ClientFailedCheckRunDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  RevisionReplyDto,
} from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  getMessages,
} from "../../../core/entities/i18n/index.ts";
import {
  CI_FAILURE_PER_RUN_MAX_CHARS,
  CI_FAILURE_TOTAL_MAX_CHARS,
  sanitizeCiFailureText,
  wrapCiFailureCodeFence,
} from "../../../core/entities/utility/index.ts";
import {
  CountVo,
  FlagVo,
  PositiveIntVo,
  PullRequestReviewStateVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  IRevisionLogic,
  ReviewRevisionDecisionDto,
  RevisionDecisionEvaluationDto,
} from "../interfaces/IRevisionLogic.ts";
import type { IRiskLogic } from "../interfaces/IRiskLogic.ts";

const MAX_SUMMARY_CHARS = 60_000;

@injectable()
export class RevisionLogic implements IRevisionLogic {
  constructor(
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
  ) {}
  countHumanChangesRequestedReviews(
    reviews: readonly ClientPullRequestReviewDto[],
  ): number {
    return reviews.filter(
      (r) =>
        r.state?.equals(PullRequestReviewStateVo.ChangesRequested) &&
        !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
    ).length;
  }
  selectRevisionReplyTargetComments(
    inlineComments: readonly ClientReviewCommentDto[] = [],
    targetReviewId?: CountVo | number | null,
  ): readonly ClientReviewCommentDto[] {
    const revId =
      targetReviewId instanceof CountVo
        ? targetReviewId.getValue()
        : targetReviewId;
    const human = inlineComments.filter(
      (c) =>
        !this.kanbanLogic.isBotLogin(c.user?.login, c.user?.type) &&
        Boolean(c.body.getValue().trim()),
    );
    if (!revId) return human;
    const rel = human.filter(
      (c) => c.pullRequestReviewId?.getValue() === revId,
    );
    return rel.length > 0 ? rel : human;
  }
  sanitizeRevisionReplies(
    replies: unknown,
    allowedIds: Iterable<number>,
  ): readonly RevisionReplyDto[] {
    if (!Array.isArray(replies)) return [];
    const allowed = new Set(allowedIds),
      seen = new Set<number>(),
      out: RevisionReplyDto[] = [];
    for (const item of replies) {
      if (!item || typeof item !== "object") continue;
      const { comment_id: id, reply } = item as {
        comment_id?: unknown;
        reply?: unknown;
      };
      const text = typeof reply === "string" ? reply.trim() : "";
      if (
        typeof id === "number" &&
        Number.isInteger(id) &&
        allowed.has(id) &&
        !seen.has(id) &&
        text
      ) {
        seen.add(id);
        out.push({ commentId: new CountVo(id), reply: new TextVo(text) });
      }
    }
    return out;
  }
  selectPendingRevisionReview({
    reviews = [],
    prComments = [],
    selfApp = null,
    checkRuns = [],
  }: Parameters<
    IRevisionLogic["selectPendingRevisionReview"]
  >[0]): ClientPullRequestReviewDto | null {
    const toTime = (v?: TextVo | string | null): number =>
      Date.parse(v instanceof TextVo ? v.getValue() : String(v ?? "")) || 0;
    let latest: ClientPullRequestReviewDto | null = null;
    for (const r of reviews) {
      if (
        !r.state?.equals(PullRequestReviewStateVo.ChangesRequested) ||
        this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type)
      )
        continue;
      if (!latest || toTime(r.submittedAt) >= toTime(latest.submittedAt))
        latest = r;
    }
    if (!latest) return null;
    const revTime = toTime(latest.submittedAt);
    // 自 App が作成した Check Run `toheros/revision`（external_id = レビュー ID）を優先し、無ければコメントへフォールバックする
    const answeredByCheckRun = checkRuns.some(
      (c) =>
        c.name.getValue() === REVISION_CHECK_RUN_NAME &&
        c.externalId?.getValue() === String(latest.id.getValue()) &&
        c.conclusion?.getValue() === "success" &&
        this.isPostedBySelfApp(c.app, selfApp),
    );
    const answered =
      answeredByCheckRun ||
      prComments.some(
        (c) =>
          (c.body?.getValue() ?? "").includes(
            REVISION_SUMMARY_COMMENT_MARKER,
          ) &&
          this.isPostedBySelfApp(c.performedViaApp, selfApp) &&
          toTime(c.createdAt) >= revTime,
      );
    const approvedLater = reviews.some(
      (r) =>
        r.state?.equals(PullRequestReviewStateVo.Approved) &&
        !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type) &&
        toTime(r.submittedAt) > revTime,
    );
    return answered || approvedLater ? null : latest;
  }
  /** `performed_via_github_app` の id / slug が自 App と一致するか（`[bot]` 判定には依存しない）。 */
  private isPostedBySelfApp(
    app: ClientAppIdentityDto | null | undefined,
    selfApp: ClientAppIdentityDto | null,
  ): boolean {
    if (!app || !selfApp) return false;
    const [id, selfId] = [app.id?.getValue(), selfApp.id?.getValue()],
      [slug, selfSlug] = [
        app.slug?.getValue().toLowerCase(),
        selfApp.slug?.getValue().toLowerCase(),
      ];
    return (
      (id !== undefined && selfId !== undefined && id === selfId) ||
      (!!slug && !!selfSlug && slug === selfSlug)
    );
  }
  buildRevisionSummaryComment(
    {
      reviewerLogin,
      reviewUrl,
      iteration,
      maxIterations,
      commitSha,
      summary,
      changedFiles = [],
      resumedFromWait = false,
      isCiFailure = false,
      locale = DEFAULT_LOCALE,
    }: Parameters<IRevisionLogic["buildRevisionSummaryComment"]>[0],
    localeOverride?: Parameters<
      IRevisionLogic["buildRevisionSummaryComment"]
    >[1],
  ): string {
    const msg = getMessages(localeOverride ?? locale),
      mention = reviewerLogin ? `@${reviewerLogin} ` : "",
      revRef =
        isCiFailure && !reviewerLogin && !reviewUrl
          ? "CI"
          : reviewUrl
            ? `[${msg.revisionReviewWord}](${reviewUrl})`
            : msg.revisionReviewWord;
    const files = changedFiles.map((f) => f.trim()).filter(Boolean),
      fileList =
        files.length > 0
          ? files.map((f) => `- \`${f}\``).join("\n")
          : `- ${msg.none}`;
    const body = [
      REVISION_SUMMARY_COMMENT_MARKER,
      msg.revisionSummaryIntro(mention, revRef, iteration, maxIterations),
      ...(resumedFromWait ? [msg.revisionResumedFromWaitNote] : []),
      "",
      msg.revisionCommitLabel(commitSha.getValue() || "HEAD"),
      "",
      msg.revisionSummaryHeading,
      String(summary ?? "").trim() || msg.revisionSummaryFailed,
      "",
      msg.revisionChangedFilesHeading,
      fileList,
    ].join("\n");
    const notice = msg.revisionSummaryTruncatedNotice;
    return body.length <= MAX_SUMMARY_CHARS
      ? body
      : body.slice(0, MAX_SUMMARY_CHARS - notice.length) + notice;
  }
  formatCiFailureFeedback(
    failedCheckRuns: readonly ClientFailedCheckRunDto[],
    locale: Parameters<
      IRevisionLogic["formatCiFailureFeedback"]
    >[1] = DEFAULT_LOCALE,
  ): string {
    if (!Array.isArray(failedCheckRuns) || failedCheckRuns.length === 0)
      return "";
    const isJa = locale === "ja",
      heading = isJa
        ? "### 失敗した CI Check Run の要約"
        : "### Failed CI Check Run Summary",
      blocks: string[] = [heading];
    let usedChars = heading.length;
    for (let i = 0; i < failedCheckRuns.length; i++) {
      const r = failedCheckRuns[i];
      if (!r) continue;
      const name = r.name.getValue().trim() || "check",
        conclusion = r.conclusion.getValue().trim() || "failure",
        url = r.detailsUrl?.getValue().trim() ?? "",
        itemHeader = `#### Check Run ${i + 1}: \`${name}\` (\`${conclusion}\`)${url ? ` — ${url}` : ""}`,
        omittedCount = failedCheckRuns.length - i,
        omittedNote = isJa
          ? `*(残り ${omittedCount} 件の失敗 Check Run は文字数上限のため省略されました)*`
          : `*(${omittedCount} additional failed Check Run(s) omitted due to size limit)*`,
        overhead = itemHeader.length + 24,
        available = CI_FAILURE_TOTAL_MAX_CHARS - usedChars - overhead;
      if (available < 80) {
        if (usedChars + 2 + omittedNote.length <= CI_FAILURE_TOTAL_MAX_CHARS) {
          blocks.push(omittedNote);
        }
        break;
      }
      const perRunLimit = Math.min(CI_FAILURE_PER_RUN_MAX_CHARS, available),
        rawSummary = r.summary.getValue().trim() || `${name} (${conclusion})`,
        sanitized = sanitizeCiFailureText(rawSummary, perRunLimit),
        fenced = wrapCiFailureCodeFence(sanitized.text),
        entry = `${itemHeader}\n${fenced}`;
      blocks.push(entry);
      usedChars += 2 + entry.length;
    }
    return blocks.join("\n\n").trim();
  }
  formatReviewFeedback(
    {
      reviews = [],
      inlineComments = [],
      targetReviewId,
      locale = DEFAULT_LOCALE,
    }: Parameters<IRevisionLogic["formatReviewFeedback"]>[0],
    localeOverride?: Parameters<IRevisionLogic["formatReviewFeedback"]>[1],
  ): string {
    const revId =
        targetReviewId instanceof CountVo
          ? targetReviewId.getValue()
          : targetReviewId,
      msg = getMessages(localeOverride ?? locale),
      humanRevs = reviews.filter(
        (r) =>
          r.state?.equals(PullRequestReviewStateVo.ChangesRequested) &&
          !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
      );
    const target =
        (revId
          ? humanRevs.find((r) => r.id.getValue() === revId)
          : undefined) ?? humanRevs.at(-1),
      sections: string[] = [];
    const targetBody = (target?.body?.getValue() ?? "").trim();
    if (target && targetBody)
      sections.push(
        `${msg.reviewOverallCommentHeading(target.user?.login?.getValue() || "reviewer")}\n${targetBody}`,
      );
    const inline = this.selectRevisionReplyTargetComments(
      inlineComments,
      target?.id ?? revId ?? null,
    );
    if (inline.length > 0)
      sections.push(
        `${msg.reviewInlineCommentsHeading}\n\n${inline
          .map((c, i) => {
            const ln = c.line?.getValue() ?? c.originalLine?.getValue() ?? null,
              p = c.path.getValue(),
              hunk = c.diffHunk?.getValue() ?? "";
            return `${msg.reviewInlineItemHeading(i + 1, ln ? `${p}:${ln}` : p, c.user?.login?.getValue() || "reviewer")}${hunk ? `\n\`\`\`diff\n${hunk.slice(-800)}\n\`\`\`` : ""}\n${c.body.getValue().trim()}`;
          })
          .join("\n\n")}`,
      );
    return sections.join("\n\n").trim();
  }
  evaluateRevisionDecision({
    revision,
    decision,
  }: Parameters<
    IRevisionLogic["evaluateRevisionDecision"]
  >[0]): RevisionDecisionEvaluationDto {
    if (revision.escalateToWait)
      return {
        action: "wait",
        waitReason: WaitReasonCategory.ReviewLimitExceeded,
        reason: revision.reason,
      };
    if (!revision.shouldRevise)
      return { action: "skip", waitReason: null, reason: revision.reason };
    if (decision?.needs_human_decision === true || decision?.proceed === false)
      return {
        action: "wait",
        waitReason: WaitReasonCategory.HumanDecisionRequired,
        reason: String(decision?.reason ?? "") || revision.reason,
      };
    return { action: "think", waitReason: null, reason: revision.reason };
  }

  evaluateReviewRevision(
    {
      prState,
      prLabels,
      linkedIssueLabels = [],
      reviews = [],
      inlineComments = [],
      targetReviewId,
      failedCheckRuns = [],
      isCiFailureTrigger = false,
      priorRevisionCount = 0,
      maxReviewIterations = DEFAULT_MAX_REVIEW_ITERATIONS,
      aiLabel = DEFAULT_AI_LABEL,
      isDraft = false,
      locale = DEFAULT_LOCALE,
    }: Parameters<IRevisionLogic["evaluateReviewRevision"]>[0],
    localeOverride?: Parameters<IRevisionLogic["evaluateReviewRevision"]>[1],
  ): ReviewRevisionDecisionDto {
    const effLocale = localeOverride ?? locale,
      msg = getMessages(effLocale),
      isCiTrigger =
        isCiFailureTrigger instanceof FlagVo
          ? isCiFailureTrigger.getValue()
          : isCiFailureTrigger === true,
      rawPrior =
        priorRevisionCount instanceof CountVo
          ? priorRevisionCount.getValue()
          : priorRevisionCount,
      priorCount =
        typeof rawPrior === "number" &&
        Number.isInteger(rawPrior) &&
        rawPrior > 0
          ? rawPrior
          : 0,
      rawMax =
        maxReviewIterations instanceof PositiveIntVo
          ? maxReviewIterations.getValue()
          : maxReviewIterations,
      maxIterations =
        typeof rawMax === "number" && Number.isInteger(rawMax) && rawMax >= 1
          ? rawMax
          : DEFAULT_MAX_REVIEW_ITERATIONS;
    const draftFlag =
      isDraft instanceof FlagVo ? isDraft.getValue() : isDraft === true;
    if (
      draftFlag ||
      String(prState ?? "").toLowerCase() !== "open" ||
      (!this.riskLogic.hasLabel(prLabels, aiLabel) &&
        !this.riskLogic.hasLabel(linkedIssueLabels, aiLabel))
    )
      return {
        shouldRevise: false,
        escalateToWait: false,
        iteration: 0,
        maxIterations,
        feedbackMarkdown: "",
        reason: "Skipped.",
      };
    const revId =
      targetReviewId instanceof CountVo
        ? targetReviewId.getValue()
        : targetReviewId;
    const humanRevs = reviews.filter(
      (r) =>
        r.state?.equals(PullRequestReviewStateVo.ChangesRequested) &&
        !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
    );
    if (isCiTrigger) {
      const blockedForCi = [
        LABEL_STATUS_WAIT,
        LABEL_HUMAN_DECISION_REQUIRED,
      ].some(
        (lbl) =>
          this.riskLogic.hasLabel(prLabels, lbl) ||
          this.riskLogic.hasLabel(linkedIssueLabels, lbl),
      );
      if (blockedForCi || failedCheckRuns.length === 0) {
        return {
          shouldRevise: false,
          escalateToWait: false,
          iteration: priorCount,
          maxIterations,
          feedbackMarkdown: "",
          reason: "Skipped.",
        };
      }
      const iteration = Math.max(priorCount, humanRevs.length) + 1;
      if (iteration > maxIterations) {
        return {
          shouldRevise: false,
          escalateToWait: true,
          iteration,
          maxIterations,
          feedbackMarkdown: "",
          reason: msg.revisionMaxIterationsExceededReason(
            maxIterations,
            iteration,
          ),
        };
      }
      const ciFeedback = this.formatCiFailureFeedback(
        failedCheckRuns,
        effLocale,
      );
      return {
        shouldRevise: Boolean(ciFeedback),
        escalateToWait: false,
        iteration,
        maxIterations,
        feedbackMarkdown: ciFeedback,
        reason: ciFeedback
          ? `Round ${iteration}/${maxIterations}.`
          : "Skipped.",
      };
    }
    const matched = revId
      ? reviews.find((r) => r.id.getValue() === revId)
      : undefined;
    if (
      matched &&
      this.kanbanLogic.isBotLogin(matched.user?.login, matched.user?.type)
    )
      return {
        shouldRevise: false,
        escalateToWait: false,
        iteration: humanRevs.length,
        maxIterations,
        feedbackMarkdown: "",
        reason: "Bot review ignored.",
      };
    const iteration = Math.max(1, humanRevs.length, priorCount + 1);
    if (iteration > maxIterations)
      return {
        shouldRevise: false,
        escalateToWait: true,
        iteration,
        maxIterations,
        feedbackMarkdown: "",
        reason: msg.revisionMaxIterationsExceededReason(
          maxIterations,
          iteration,
        ),
      };
    const reviewFeedback = this.formatReviewFeedback({
        reviews,
        inlineComments,
        targetReviewId,
        locale: effLocale,
      }),
      ciFeedback =
        failedCheckRuns.length > 0
          ? this.formatCiFailureFeedback(failedCheckRuns, effLocale)
          : "",
      feedbackMarkdown = [reviewFeedback, ciFeedback]
        .filter(Boolean)
        .join("\n\n")
        .trim();
    return feedbackMarkdown
      ? {
          shouldRevise: true,
          escalateToWait: false,
          iteration,
          maxIterations,
          feedbackMarkdown,
          reason: `Round ${iteration}/${maxIterations}.`,
        }
      : {
          shouldRevise: false,
          escalateToWait: true,
          iteration,
          maxIterations,
          feedbackMarkdown: "",
          reason: msg.revisionNoActionableFeedbackReason,
        };
  }
}
