import { inject, injectable } from "inversify";
import {
  BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER,
  DEFAULT_AI_LABEL,
  DEFAULT_AUTO_REBASE_ON_CONFLICT,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  DISCOVERED_FROM_KEY,
  DISCOVERED_FROM_LINE_PATTERN,
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_HUMAN_DECISION_REQUIRED,
  LABEL_STATUS_WAIT,
  REVISION_CHECK_RUN_NAME,
  REVISION_SUMMARY_COMMENT_MARKER,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  AiLoopConfigDto,
  ChildDiscoveryAcceptanceDto,
  ClientAppIdentityDto,
  ClientFailedCheckRunDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  Gate3AutoMergeDecisionDto,
  MergeConflictActionDto,
  ParentDiscoveryQuotaDecisionDto,
  ReachedDiscoveryLimitDto,
  ReleasePromotionDecisionDto,
  RepositoryHierarchyConfigDto,
  RevisionReplyDto,
  RiskMatrixDto,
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
  type BodyVo,
  BranchName,
  ChildDiscoveryRejectionVo,
  type CommitSha,
  CountVo,
  DEFAULT_GATE3_RISK_MATRIX_DTO,
  DEFAULT_TAG_BRANCH_PATTERN,
  DiscoveryLimitKeyVo,
  FlagVo,
  type Gate3ReasonCodeValue,
  Gate3ReasonCodeVo,
  HeadCiStateVo,
  IssueKeyVo,
  IssueNumber,
  MergeConflictActionVo,
  PositiveIntVo,
  PullRequestReviewStateVo,
  RepositorySlug,
  RiskMatrixVo,
  TagBranchPatternVo,
  TextVo,
  type TitleVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../interfaces/IDiffGuardrailLogic.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  DiscoveryQuotaDecisionDto,
  Gate3AutoMergeInputDto,
  IPrMergeLogic,
  LoopMergeTriggerKind,
  ReviewRevisionDecisionDto,
  RevisionDecisionEvaluationDto,
} from "../interfaces/IPrMergeLogic.ts";
import type { IRiskLogic } from "../interfaces/IRiskLogic.ts";

const branchStr = (b: BranchName | string): string =>
    (b instanceof BranchName ? b.getValue() : String(b ?? "")).trim(),
  MAX_SUMMARY_CHARS = 60_000;

@injectable()
export class PrMergeLogic implements IPrMergeLogic {
  constructor(
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.DiffGuardrailLogic)
    private readonly diffGuardrailLogic: IDiffGuardrailLogic,
  ) {}
  resolveLatestApprovedCommitId(
    reviews: readonly ClientPullRequestReviewDto[],
  ): CommitSha | null {
    let approved: CommitSha | null = null;
    for (const r of reviews) {
      const st = r.state;
      if (st?.equals(PullRequestReviewStateVo.Approved))
        approved = r.commitId ?? null;
      else if (
        st?.equals(PullRequestReviewStateVo.ChangesRequested) ||
        st?.equals(PullRequestReviewStateVo.Dismissed)
      )
        approved = null;
    }
    return approved;
  }
  countHumanChangesRequestedReviews(
    reviews: readonly ClientPullRequestReviewDto[],
  ): number {
    return reviews.filter(
      (r) =>
        r.state?.equals(PullRequestReviewStateVo.ChangesRequested) &&
        !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
    ).length;
  }
  extractLinkedIssueNumber(
    text?: string | null,
    issueKeyPrefix?: string,
  ): IssueNumber | null {
    for (const m of String(text ?? "").matchAll(
      IssueKeyVo.linkedReferencePattern(issueKeyPrefix),
    )) {
      const vo = new IssueNumber(Number(m[1]));
      if (vo.isValid()) return vo;
    }
    return null;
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
    IPrMergeLogic["selectPendingRevisionReview"]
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
    }: Parameters<IPrMergeLogic["buildRevisionSummaryComment"]>[0],
    localeOverride?: Parameters<
      IPrMergeLogic["buildRevisionSummaryComment"]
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
      IPrMergeLogic["formatCiFailureFeedback"]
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
    }: Parameters<IPrMergeLogic["formatReviewFeedback"]>[0],
    localeOverride?: Parameters<IPrMergeLogic["formatReviewFeedback"]>[1],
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
    IPrMergeLogic["evaluateRevisionDecision"]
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
    }: Parameters<IPrMergeLogic["evaluateReviewRevision"]>[0],
    localeOverride?: Parameters<IPrMergeLogic["evaluateReviewRevision"]>[1],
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
  evaluateReleasePromotion({
    issueNumber,
    prState,
    prLabels,
    linkedIssueLabels = [],
    aiLabel = DEFAULT_AI_LABEL,
    headCiState,
    headBranch,
    tagPattern,
    isProjectIntegrationPr = false,
    isDraft = false,
    locale = DEFAULT_LOCALE,
  }: Parameters<
    IPrMergeLogic["evaluateReleasePromotion"]
  >[0]): ReleasePromotionDecisionDto {
    const isProjectIntegration =
        isProjectIntegrationPr instanceof FlagVo
          ? isProjectIntegrationPr.getValue()
          : Boolean(isProjectIntegrationPr),
      draftFlag =
        isDraft instanceof FlagVo ? isDraft.getValue() : isDraft === true;
    if (
      draftFlag ||
      String(prState ?? "").toLowerCase() !== "open" ||
      this.isReleaseCandidatePr({ headBranch, tagPattern }) ||
      (!this.riskLogic.hasLabel(prLabels, aiLabel) &&
        !this.riskLogic.hasLabel(linkedIssueLabels, aiLabel))
    )
      return {
        issueNumber,
        shouldPromote: new FlagVo(false),
        escalateToWait: new FlagVo(false),
        reason: new TextVo("Skipped."),
      };
    const msg = getMessages(locale),
      blocked = this.riskLogic.hasLabel(prLabels, LABEL_AUTO_RELEASE_BLOCKED),
      eligible = this.riskLogic.hasLabel(prLabels, LABEL_AUTO_RELEASE_ELIGIBLE),
      ciState =
        headCiState instanceof HeadCiStateVo
          ? headCiState.getValue()
          : (headCiState ?? null);
    if (!blocked && eligible)
      return {
        issueNumber,
        shouldPromote: new FlagVo(true),
        escalateToWait: new FlagVo(false),
        reason: new TextVo("Eligible for auto-release."),
      };
    // 案 A: 信頼済みコラボレータの APPROVED は人間のリリース判断とみなし、純粋 CI 成功時は blocked / eligible 未付与でも昇格を許可する。
    if (ciState === "succeeded")
      return {
        issueNumber,
        shouldPromote: new FlagVo(true),
        escalateToWait: new FlagVo(false),
        reason: new TextVo("Approved by trusted reviewer with passing CI."),
      };
    const baseReason = blocked
      ? `Label \`${LABEL_AUTO_RELEASE_BLOCKED}\` is set on the PR.`
      : `Label \`${LABEL_AUTO_RELEASE_ELIGIBLE}\` is missing on the PR (Gate 2 may not have completed or re-run after the latest push).`;
    // Gate 2 / CI 実行中（blocked 未付与かつ CI pending）の早期 Approve では Wait 退避せず InReview を維持する。
    if (!blocked && ciState === "pending")
      return {
        issueNumber,
        shouldPromote: new FlagVo(false),
        escalateToWait: new FlagVo(false),
        reason: new TextVo(`${baseReason} (${msg.gate3ReasonCiNotSuccess})`),
      };
    return {
      issueNumber,
      shouldPromote: new FlagVo(false),
      escalateToWait: new FlagVo(!isProjectIntegration),
      reason: new TextVo(
        ciState === "failed" || ciState === "pending"
          ? `${baseReason} (${msg.gate3ReasonCiNotSuccess})`
          : baseReason,
      ),
    };
  }
  private isReleaseCandidatePr(input: {
    readonly headBranch?: BranchName | string | null;
    readonly tagPattern?: TagBranchPatternVo | string | null;
  }): boolean {
    const head = branchStr(input.headBranch ?? "");
    if (!head) return false;
    const pattern =
      input.tagPattern instanceof TagBranchPatternVo
        ? input.tagPattern
        : new TagBranchPatternVo(
            input.tagPattern ?? DEFAULT_TAG_BRANCH_PATTERN,
          );
    return pattern.isValid()
      ? pattern.extractVersion(head) !== null
      : TagBranchPatternVo.default().extractVersion(head) !== null;
  }
  evaluateGate3AutoMerge(
    input: Gate3AutoMergeInputDto,
  ): Gate3AutoMergeDecisionDto {
    const { gate3, prLabels } = input,
      issueLabels = input.linkedIssueLabels ?? [],
      no = (reasonCode: Gate3ReasonCodeValue): Gate3AutoMergeDecisionDto => ({
        shouldMerge: new FlagVo(false),
        reasonCode: new Gate3ReasonCodeVo(reasonCode),
      }),
      has = (l: string): boolean => this.riskLogic.hasLabel(prLabels, l),
      hasInIssue = (l: string): boolean =>
        this.riskLogic.hasLabel(issueLabels, l),
      exceeds = (
        value: number,
        max?: PositiveIntVo | number | null,
      ): boolean => {
        const n = max instanceof PositiveIntVo ? max.getValue() : max;
        return typeof n === "number" && n > 0 && value > n;
      },
      gate3Enabled =
        gate3?.enabled instanceof FlagVo
          ? gate3.enabled.getValue()
          : gate3?.enabled;
    // リリース候補 PR（tag ブランチ head）は gate3 設定に関わらず自動マージ禁止（develop へのマージは人間が判断する）。
    if (this.isReleaseCandidatePr(input)) return no("release_candidate_pr");
    if (gate3Enabled !== true) return no("disabled");
    const aiLabel = String(input.aiLabel ?? DEFAULT_AI_LABEL);
    if (!has(aiLabel) && !hasInIssue(aiLabel)) return no("missing_ai_label");
    if (!has(LABEL_AUTO_RELEASE_ELIGIBLE)) return no("missing_eligible_label");
    if (has(LABEL_AUTO_RELEASE_BLOCKED)) return no("blocked_label");
    if (has(LABEL_STATUS_WAIT) || hasInIssue(LABEL_STATUS_WAIT))
      return no("wait_label");
    const draftFlag =
      input.isDraft instanceof FlagVo
        ? input.isDraft.getValue()
        : input.isDraft === true;
    if (draftFlag) return no("not_mergeable");
    const { impact, severity } =
      this.riskLogic.extractRiskFromLabels(issueLabels);
    if (!impact || !severity) return no("missing_risk_labels");
    // riskFloors 有効時は変更パス（testDirs 除外前の全 filename）の下限とラベル値の最大値で判定する。
    const riskFloors = input.riskFloors ?? [];
    let effImpact = impact,
      effSeverity = severity;
    if (riskFloors.length > 0) {
      if (!Array.isArray(input.changedFileStats)) return no("risk_not_allowed");
      const changedPaths = input.changedFileStats.map((f) => f.filename);
      effImpact = this.riskLogic.maxImpact(
        impact,
        this.riskLogic.deriveMinimumImpact({
          guardrailResult: { passed: new FlagVo(true) },
          changedPaths,
          riskFloors,
        }),
      );
      effSeverity = this.riskLogic.maxSeverity(
        severity,
        this.riskLogic.deriveMinimumSeverity({ changedPaths, riskFloors }),
      );
    }
    if (
      !this.riskLogic.isAllowedInMatrix(
        effImpact,
        effSeverity,
        gate3.riskMatrix ?? DEFAULT_GATE3_RISK_MATRIX_DTO,
      )
    )
      return no("risk_not_allowed");
    const testDirs = Array.isArray(input.testDirs) ? input.testDirs : [],
      countedStats = Array.isArray(input.changedFileStats)
        ? testDirs.length > 0
          ? input.changedFileStats.filter(
              (f) =>
                !this.diffGuardrailLogic.isTestPath(
                  f.filename instanceof TextVo
                    ? f.filename.getValue()
                    : f.filename,
                  testDirs,
                ),
            )
          : input.changedFileStats
        : null,
      unwrapLines = (v: CountVo | number): number =>
        v instanceof CountVo ? v.getValue() : v,
      effectiveChangedFiles =
        countedStats !== null ? countedStats.length : input.changedFiles,
      effectiveChangedLines =
        countedStats !== null
          ? countedStats.reduce(
              (s, f) => s + unwrapLines(f.additions) + unwrapLines(f.deletions),
              0,
            )
          : input.changedLines;
    if (exceeds(effectiveChangedFiles, gate3.maxChangedFiles))
      return no("too_many_files");
    if (exceeds(effectiveChangedLines, gate3.maxChangedLines))
      return no("too_many_lines");
    if (input.protectedPathChanged) return no("protected_path_changed");
    if (!input.ciSucceeded) return no("ci_not_success");
    if (input.mergeable !== true) return no("not_mergeable");
    if (
      String(input.mergeableState ?? "")
        .trim()
        .toLowerCase() === "dirty"
    )
      return no("dirty");
    if (input.unresolvedReviewComments > 0)
      return no("unresolved_review_comments");
    if (input.isParentProjectPr) return no("parent_project_pr");
    const exclChild = input.gate3.excludeProjectChildPr;
    const excludeChild =
      exclChild instanceof FlagVo ? exclChild.getValue() : exclChild === true;
    if (excludeChild && input.isProjectChildPr === true)
      return no("project_child_pr");
    return { shouldMerge: new FlagVo(true), reasonCode: Gate3ReasonCodeVo.Ok };
  }
  evaluateMergeConflictAction(
    {
      mergeable,
      mergeableState = "",
      autoRebaseOnConflict = DEFAULT_AUTO_REBASE_ON_CONFLICT,
      locale = DEFAULT_LOCALE,
    }: Parameters<IPrMergeLogic["evaluateMergeConflictAction"]>[0],
    localeOverride?: Parameters<
      IPrMergeLogic["evaluateMergeConflictAction"]
    >[1],
  ): MergeConflictActionDto {
    const state = String(mergeableState ?? "")
        .trim()
        .toLowerCase(),
      allowRebase =
        autoRebaseOnConflict instanceof FlagVo
          ? autoRebaseOnConflict.getValue()
          : autoRebaseOnConflict;
    return mergeable === false || state === "dirty" || state === "behind"
      ? allowRebase
        ? {
            action: MergeConflictActionVo.RebaseAndMerge,
            reason: new TextVo("Rebase required."),
          }
        : {
            action: MergeConflictActionVo.EscalateWait,
            reason: new TextVo(
              getMessages(localeOverride ?? locale)
                .autoRebaseDisabledWaitReason,
            ),
          }
      : {
          action: MergeConflictActionVo.MergeDirect,
          reason: new TextVo("Mergeable."),
        };
  }
  canAttemptAiConflictResolution(
    {
      conflictedFiles,
      protectedGlobs = [],
      hasAnthropicAuth,
      locale = DEFAULT_LOCALE,
    }: Parameters<IPrMergeLogic["canAttemptAiConflictResolution"]>[0],
    localeOverride?: Parameters<
      IPrMergeLogic["canAttemptAiConflictResolution"]
    >[1],
  ): {
    readonly allowed: boolean;
    readonly reason: string;
  } {
    const msg = getMessages(localeOverride ?? locale);
    if (conflictedFiles.length === 0)
      return { allowed: false, reason: "No conflicted files." };
    for (const f of conflictedFiles)
      if (this.diffGuardrailLogic.matchesAnyGlob(f, protectedGlobs).length > 0)
        return {
          allowed: false,
          reason: msg.protectedPathConflictReason(f),
        };
    return hasAnthropicAuth
      ? { allowed: true, reason: "Safe." }
      : { allowed: false, reason: msg.anthropicAuthMissingReason };
  }
  findProtectedPathChanges(
    nameOnlyDiffOutput: string,
    protectedGlobs: readonly (TextVo | string)[],
  ): readonly string[] {
    return String(nameOnlyDiffOutput ?? "")
      .split("\n")
      .map((f) => f.trim())
      .filter(
        (f) =>
          f !== "" &&
          this.diffGuardrailLogic.matchesAnyGlob(f, protectedGlobs).length > 0,
      );
  }
  hasUnresolvedConflictMarkers(content: string): boolean {
    return /^(?:<{7}|={7}|>{7})(?:\s|$)/m.test(String(content ?? ""));
  }
  shouldExplicitlyCloseLinkedIssueAfterMerge({
    baseBranch,
    defaultBranch,
  }: Parameters<
    IPrMergeLogic["shouldExplicitlyCloseLinkedIssueAfterMerge"]
  >[0]): boolean {
    const b = branchStr(baseBranch),
      d = branchStr(defaultBranch);
    return Boolean(b && d && b !== d);
  }
  private matchesProjectBasePattern(
    branch: string,
    rawPattern?: Parameters<
      IPrMergeLogic["classifyLoopMergeTrigger"]
    >[0]["projectBasePattern"],
  ): boolean {
    if (!branch) return false;
    const pat = (
      rawPattern && typeof rawPattern === "object" && "getValue" in rawPattern
        ? rawPattern.getValue()
        : String(rawPattern ?? "")
    ).trim();
    const effective = pat.includes(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER)
      ? pat
      : DEFAULT_PROJECT_BASE_BRANCH_PATTERN;
    const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(
      `^${effective.split(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER).map(esc).join("\\d+")}$`,
    ).test(branch);
  }
  classifyLoopMergeTrigger({
    headBranch,
    baseBranch,
    defaultBranch,
    projectBasePattern,
    tagPattern,
  }: Parameters<
    IPrMergeLogic["classifyLoopMergeTrigger"]
  >[0]): LoopMergeTriggerKind | null {
    const head = branchStr(headBranch ?? ""),
      base = branchStr(baseBranch ?? ""),
      def = branchStr(defaultBranch ?? "");
    if (!head || !base || (def && base === def)) return null;
    if (this.isReleaseCandidatePr({ headBranch: head, tagPattern }))
      return null;
    const isBaseProject = this.matchesProjectBasePattern(
      base,
      projectBasePattern,
    );
    const isHeadProject = this.matchesProjectBasePattern(
      head,
      projectBasePattern,
    );
    if (isBaseProject && !isHeadProject) return "child_to_project_base";
    const isBaseTag = this.isReleaseCandidatePr({
      headBranch: base,
      tagPattern,
    });
    if (!isBaseTag) return null;
    return isHeadProject ? "project_to_tag" : "single_to_tag";
  }
  buildDiscoveredIssueBody(
    body: BodyVo | string,
    source: RepositorySlug,
  ): string {
    const text = typeof body === "string" ? body : body.getValue();
    return `${DISCOVERED_FROM_KEY}: ${source.getValue()}\n\n${text}`.trimEnd();
  }
  extractDiscoveredFrom(body?: BodyVo | string | null): RepositorySlug | null {
    const text = (
      typeof body === "string" ? body : (body?.getValue() ?? "")
    ).replace(/<!--[\s\S]*?(?:-->|$)/g, "");
    for (const [, slug] of text.matchAll(DISCOVERED_FROM_LINE_PATTERN)) {
      const repository = new RepositorySlug(slug ?? "");
      if (repository.isValid()) return repository;
    }
    return null;
  }
  countIssuesDiscoveredFrom(
    bodies: readonly (BodyVo | string | null | undefined)[],
    source: RepositorySlug,
  ): number {
    const target = source.getValue().toLowerCase();
    return bodies.filter(
      (body) =>
        this.extractDiscoveredFrom(body)?.getValue().toLowerCase() === target,
    ).length;
  }
  countDiscoveredIssues(
    bodies: readonly (BodyVo | string | null | undefined)[],
  ): number {
    return bodies.filter((body) => this.extractDiscoveredFrom(body) !== null)
      .length;
  }
  isDuplicateIssueTitle(
    title: TitleVo | TextVo | string,
    existingTitles: readonly (TitleVo | TextVo | string)[],
  ): boolean {
    const normalize = (value: TitleVo | TextVo | string): string =>
      (typeof value === "string" ? value : value.getValue())
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase();
    const target = normalize(title);
    return existingTitles.some((existing) => normalize(existing) === target);
  }
  evaluateChildDiscoveryAcceptance(
    parentConfig: Pick<AiLoopConfigDto, "loop" | "repositories"> | null,
    child: RepositorySlug,
  ): ChildDiscoveryAcceptanceDto {
    const reject = (
      rejection: ChildDiscoveryRejectionVo,
    ): ChildDiscoveryAcceptanceDto => ({
      rejection,
      applyAiLabel: new FlagVo(false),
    });
    if (parentConfig === null)
      return reject(ChildDiscoveryRejectionVo.Unreadable);
    const target = child.getValue().toLowerCase();
    const registered = parentConfig.repositories?.children.some(
      ({ slug }) => slug.getValue().toLowerCase() === target,
    );
    if (!registered) return reject(ChildDiscoveryRejectionVo.Unregistered);
    return {
      rejection: null,
      applyAiLabel:
        parentConfig.loop.discoveredFromChildren?.aiLabel ?? new FlagVo(true),
    };
  }
  resolveDiscoveryTargetRepository(
    repositories: Pick<RepositoryHierarchyConfigDto, "parents"> | undefined,
    self: RepositorySlug,
  ): RepositorySlug {
    return repositories?.parents[0]?.slug ?? self;
  }
  evaluateDiscoveryQuota({
    loopConfig = {},
    openAiBacklogCount = 0,
    discoverOnly,
    releasedCount,
    mergeTriggerMatched,
  }: Parameters<
    IPrMergeLogic["evaluateDiscoveryQuota"]
  >[0]): DiscoveryQuotaDecisionDto {
    const enabled =
      loopConfig.enabled instanceof FlagVo
        ? loopConfig.enabled.getValue()
        : loopConfig.enabled;
    if (enabled === false)
      return { shouldDiscover: false, reason: "Discovery disabled." };
    const discoverOnPush =
      loopConfig.discoverOnPush instanceof FlagVo
        ? loopConfig.discoverOnPush.getValue()
        : loopConfig.discoverOnPush;
    if (discoverOnPush === false && discoverOnly !== true)
      return {
        shouldDiscover: false,
        reason: "Discovery on push disabled (loop.discoverOnPush: false).",
      };
    if (mergeTriggerMatched === false && discoverOnly !== true)
      return {
        shouldDiscover: false,
        reason: "Merged PR is outside the 3 loop discovery triggers.",
      };
    if (
      (discoverOnly !== undefined ||
        releasedCount !== undefined ||
        mergeTriggerMatched !== undefined) &&
      discoverOnly !== true &&
      mergeTriggerMatched !== true &&
      !(typeof releasedCount === "number" && releasedCount > 0)
    )
      return {
        shouldDiscover: false,
        reason:
          "No discovery trigger (not discoverOnly and no eligible merge trigger).",
      };
    const raw: unknown =
      loopConfig.maxOpenAiBacklogIssues instanceof CountVo
        ? loopConfig.maxOpenAiBacklogIssues.getValue()
        : loopConfig.maxOpenAiBacklogIssues;
    const max =
      typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0
        ? raw
        : DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES;
    return {
      shouldDiscover: openAiBacklogCount < max,
      reason: `${openAiBacklogCount}/${max}`,
    };
  }
  evaluateParentDiscoveryQuota({
    childMaxOpenIssues,
    parentDiscoveredFromChildren,
    openPerChildCount,
    openTotalCount,
  }: Parameters<
    IPrMergeLogic["evaluateParentDiscoveryQuota"]
  >[0]): ParentDiscoveryQuotaDecisionDto {
    const unwrapNonNegInt = (v: unknown): number | null => {
      const raw = v instanceof CountVo ? v.getValue() : v;
      return typeof raw === "number" && Number.isSafeInteger(raw) && raw >= 0
        ? raw
        : null;
    };
    const childMax =
      unwrapNonNegInt(childMaxOpenIssues) ?? DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES;
    const parentPerChildMax = unwrapNonNegInt(
      parentDiscoveredFromChildren?.maxOpenPerChild,
    );
    const parentTotalMax = unwrapNonNegInt(
      parentDiscoveredFromChildren?.maxOpenTotal,
    );
    const perChild = unwrapNonNegInt(openPerChildCount) ?? 0;
    const total = unwrapNonNegInt(openTotalCount) ?? 0;

    const reachedLimits: ReachedDiscoveryLimitDto[] = [];
    let remaining = Math.max(0, childMax - perChild);
    if (perChild >= childMax) {
      reachedLimits.push({
        name: DiscoveryLimitKeyVo.ChildMaxOpenAiBacklogIssues,
        limit: new CountVo(childMax),
        currentCount: new CountVo(perChild),
      });
    }
    if (parentPerChildMax !== null) {
      remaining = Math.min(
        remaining,
        Math.max(0, parentPerChildMax - perChild),
      );
      if (perChild >= parentPerChildMax) {
        reachedLimits.push({
          name: DiscoveryLimitKeyVo.ParentMaxOpenPerChild,
          limit: new CountVo(parentPerChildMax),
          currentCount: new CountVo(perChild),
        });
      }
    }
    if (parentTotalMax !== null) {
      remaining = Math.min(remaining, Math.max(0, parentTotalMax - total));
      if (total >= parentTotalMax) {
        reachedLimits.push({
          name: DiscoveryLimitKeyVo.ParentMaxOpenTotal,
          limit: new CountVo(parentTotalMax),
          currentCount: new CountVo(total),
        });
      }
    }
    return {
      canCreate: new FlagVo(reachedLimits.length === 0),
      remainingCount: new CountVo(remaining),
      reachedLimits,
    };
  }
}
