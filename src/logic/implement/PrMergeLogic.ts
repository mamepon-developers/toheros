import { inject, injectable } from "inversify";
import {
  buildLinkedIssueReferencePattern,
  DEFAULT_AI_LABEL,
  DEFAULT_AUTO_REBASE_ON_CONFLICT,
  DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES,
  DEFAULT_MAX_REVIEW_ITERATIONS,
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_AUTO_RELEASE_ELIGIBLE,
  LABEL_STATUS_WAIT,
  LINKED_ISSUE_REFERENCE_PATTERN,
  REVISION_SUMMARY_COMMENT_MARKER,
} from "../../../core/entities/constants/index.ts";
import { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ReleasePromotionDecisionDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import {
  DEFAULT_LOCALE,
  getMessages,
} from "../../../core/entities/i18n/index.ts";
import {
  BranchName,
  CountVo,
  FlagVo,
  IssueNumber,
  PositiveIntVo,
  RiskMatrixVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IDiffGuardrailLogic } from "../interfaces/IDiffGuardrailLogic.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import type {
  DiscoveryQuotaDecisionDto,
  Gate3AutoMergeDecisionDto,
  Gate3AutoMergeInputDto,
  Gate3ReasonCode,
  IPrMergeLogic,
  MergeConflictActionDto,
  PullRequestInlineCommentInputDto,
  PullRequestReviewInputDto,
  ReviewRevisionDecisionDto,
  RevisionDecisionEvaluationDto,
  RevisionReplyDto,
} from "../interfaces/IPrMergeLogic.ts";
import type { IRiskLogic } from "../interfaces/IRiskLogic.ts";

const DEFAULT_GATE3_RISK_MATRIX: RiskMatrixDto = RiskMatrixVo.fromPlain({
    Low: { Low: true, Medium: false, High: false },
    Medium: { Low: false, Medium: false, High: false },
    High: { Low: false, Medium: false, High: false },
  }),
  branchStr = (b: BranchName | string): string =>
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
  extractLinkedIssueNumber(
    text?: string | null,
    issueKeyPrefix?: string,
  ): IssueNumber | null {
    for (const m of String(text ?? "").matchAll(
      issueKeyPrefix
        ? buildLinkedIssueReferencePattern(issueKeyPrefix)
        : LINKED_ISSUE_REFERENCE_PATTERN,
    )) {
      const vo = new IssueNumber(Number(m[1]));
      if (vo.isValid()) return vo;
    }
    return null;
  }
  selectRevisionReplyTargetComments(
    inlineComments: readonly PullRequestInlineCommentInputDto[] = [],
    targetReviewId?: number | null,
  ): readonly PullRequestInlineCommentInputDto[] {
    const human = inlineComments.filter(
      (c) =>
        !this.kanbanLogic.isBotLogin(c.user?.login, c.user?.type) &&
        Boolean(String(c.body ?? "").trim()),
    );
    if (!targetReviewId) return human;
    const rel = human.filter(
      (c) => c.pull_request_review_id === targetReviewId,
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
        out.push({ comment_id: id, reply: text });
      }
    }
    return out;
  }
  selectPendingRevisionReview({
    reviews = [],
    prComments = [],
  }: Parameters<
    IPrMergeLogic["selectPendingRevisionReview"]
  >[0]): PullRequestReviewInputDto | null {
    const toTime = (v?: string | null): number =>
      Date.parse(String(v ?? "")) || 0;
    let latest: PullRequestReviewInputDto | null = null;
    for (const r of reviews) {
      if (
        String(r.state ?? "").toUpperCase() !== "CHANGES_REQUESTED" ||
        this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type)
      )
        continue;
      if (!latest || toTime(r.submitted_at) >= toTime(latest.submitted_at))
        latest = r;
    }
    if (!latest) return null;
    const revTime = toTime(latest.submitted_at);
    const answered = prComments.some(
      (c) =>
        String(c.body ?? "").includes(REVISION_SUMMARY_COMMENT_MARKER) &&
        toTime(c.created_at) >= revTime,
    );
    const approvedLater = reviews.some(
      (r) =>
        String(r.state ?? "").toUpperCase() === "APPROVED" &&
        !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type) &&
        toTime(r.submitted_at) > revTime,
    );
    return answered || approvedLater ? null : latest;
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
      locale = DEFAULT_LOCALE,
    }: Parameters<IPrMergeLogic["buildRevisionSummaryComment"]>[0],
    localeOverride?: Parameters<
      IPrMergeLogic["buildRevisionSummaryComment"]
    >[1],
  ): string {
    const msg = getMessages(localeOverride ?? locale),
      mention = reviewerLogin ? `@${reviewerLogin} ` : "",
      revRef = reviewUrl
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
      msg.revisionCommitLabel(commitSha),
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
  formatReviewFeedback(
    {
      reviews = [],
      inlineComments = [],
      targetReviewId,
      locale = DEFAULT_LOCALE,
    }: Parameters<IPrMergeLogic["formatReviewFeedback"]>[0],
    localeOverride?: Parameters<IPrMergeLogic["formatReviewFeedback"]>[1],
  ): string {
    const msg = getMessages(localeOverride ?? locale),
      humanRevs = reviews.filter(
        (r) =>
          String(r.state ?? "").toUpperCase() === "CHANGES_REQUESTED" &&
          !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
      );
    const target =
        (targetReviewId
          ? humanRevs.find((r) => r.id === targetReviewId)
          : undefined) ?? humanRevs.at(-1),
      sections: string[] = [];
    if (target && String(target.body ?? "").trim())
      sections.push(
        `${msg.reviewOverallCommentHeading(target.user?.login || "reviewer")}\n${String(target.body).trim()}`,
      );
    const inline = this.selectRevisionReplyTargetComments(
      inlineComments,
      target?.id ?? targetReviewId ?? null,
    );
    if (inline.length > 0)
      sections.push(
        `${msg.reviewInlineCommentsHeading}\n\n${inline.map((c, i) => `${msg.reviewInlineItemHeading(i + 1, (c.line ?? c.original_line) ? `${c.path}:${c.line ?? c.original_line}` : c.path, c.user?.login || "reviewer")}${c.diff_hunk ? `\n\`\`\`diff\n${c.diff_hunk.slice(-800)}\n\`\`\`` : ""}\n${c.body.trim()}`).join("\n\n")}`,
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
      maxReviewIterations = DEFAULT_MAX_REVIEW_ITERATIONS,
      aiLabel = DEFAULT_AI_LABEL,
      locale = DEFAULT_LOCALE,
    }: Parameters<IPrMergeLogic["evaluateReviewRevision"]>[0],
    localeOverride?: Parameters<IPrMergeLogic["evaluateReviewRevision"]>[1],
  ): ReviewRevisionDecisionDto {
    const effLocale = localeOverride ?? locale,
      msg = getMessages(effLocale),
      rawMax =
        maxReviewIterations instanceof PositiveIntVo
          ? maxReviewIterations.getValue()
          : maxReviewIterations,
      maxIterations =
        typeof rawMax === "number" && Number.isInteger(rawMax) && rawMax >= 1
          ? rawMax
          : DEFAULT_MAX_REVIEW_ITERATIONS;
    if (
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
    const humanRevs = reviews.filter(
      (r) =>
        String(r.state ?? "").toUpperCase() === "CHANGES_REQUESTED" &&
        !this.kanbanLogic.isBotLogin(r.user?.login, r.user?.type),
    );
    const matched = targetReviewId
      ? reviews.find((r) => r.id === targetReviewId)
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
    const iteration = Math.max(1, humanRevs.length);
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
    const feedbackMarkdown = this.formatReviewFeedback({
      reviews,
      inlineComments,
      targetReviewId,
      locale: effLocale,
    });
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
  }: Parameters<
    IPrMergeLogic["evaluateReleasePromotion"]
  >[0]): ReleasePromotionDecisionDto {
    if (
      String(prState ?? "").toLowerCase() !== "open" ||
      (!this.riskLogic.hasLabel(prLabels, aiLabel) &&
        !this.riskLogic.hasLabel(linkedIssueLabels, aiLabel))
    )
      return {
        issueNumber,
        shouldPromote: new FlagVo(false),
        escalateToWait: new FlagVo(false),
        reason: new TextVo("Skipped."),
      };
    const blocked = this.riskLogic.hasLabel(
        prLabels,
        LABEL_AUTO_RELEASE_BLOCKED,
      ),
      eligible = this.riskLogic.hasLabel(prLabels, LABEL_AUTO_RELEASE_ELIGIBLE),
      ok = !blocked && eligible;
    return {
      issueNumber,
      shouldPromote: new FlagVo(ok),
      escalateToWait: new FlagVo(!ok),
      reason: new TextVo(
        ok
          ? "Eligible for auto-release."
          : blocked
            ? `Label \`${LABEL_AUTO_RELEASE_BLOCKED}\` is set on the PR.`
            : `Label \`${LABEL_AUTO_RELEASE_ELIGIBLE}\` is missing on the PR (Gate 2 may not have completed or re-run after the latest push).`,
      ),
    };
  }
  evaluateGate3AutoMerge(
    input: Gate3AutoMergeInputDto,
  ): Gate3AutoMergeDecisionDto {
    const { gate3, prLabels } = input,
      no = (reasonCode: Gate3ReasonCode): Gate3AutoMergeDecisionDto => ({
        shouldMerge: false,
        reasonCode,
      }),
      has = (l: string): boolean => this.riskLogic.hasLabel(prLabels, l),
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
    if (gate3Enabled !== true) return no("disabled");
    if (!has(String(input.aiLabel ?? DEFAULT_AI_LABEL)))
      return no("missing_ai_label");
    if (!has(LABEL_AUTO_RELEASE_ELIGIBLE)) return no("missing_eligible_label");
    if (has(LABEL_AUTO_RELEASE_BLOCKED)) return no("blocked_label");
    if (has(LABEL_STATUS_WAIT)) return no("wait_label");
    const { impact, severity } = this.riskLogic.extractRiskFromLabels(prLabels);
    if (!impact || !severity) return no("missing_risk_labels");
    if (
      !this.riskLogic.isAllowedInMatrix(
        impact,
        severity,
        gate3.riskMatrix ?? DEFAULT_GATE3_RISK_MATRIX,
      )
    )
      return no("risk_not_allowed");
    if (exceeds(input.changedFiles, gate3.maxChangedFiles))
      return no("too_many_files");
    if (exceeds(input.changedLines, gate3.maxChangedLines))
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
    return { shouldMerge: true, reasonCode: "ok" };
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
        ? { action: "rebase_and_merge", reason: "Rebase required." }
        : {
            action: "escalate_wait",
            reason: getMessages(localeOverride ?? locale)
              .autoRebaseDisabledWaitReason,
          }
      : { action: "merge_direct", reason: "Mergeable." };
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
  evaluateDiscoveryQuota({
    loopConfig = {},
    openAiBacklogCount = 0,
    discoverOnly,
    releasedCount,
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
    if (
      (discoverOnly !== undefined || releasedCount !== undefined) &&
      discoverOnly !== true &&
      !(typeof releasedCount === "number" && releasedCount > 0)
    )
      return {
        shouldDiscover: false,
        reason:
          "No discovery trigger (not discoverOnly and no released AI issues).",
      };
    const raw: unknown =
      loopConfig.maxOpenAiBacklogIssues instanceof CountVo
        ? loopConfig.maxOpenAiBacklogIssues.getValue()
        : loopConfig.maxOpenAiBacklogIssues;
    const max =
      typeof raw === "number" && Number.isInteger(raw) && raw >= 0
        ? raw
        : DEFAULT_MAX_OPEN_AI_BACKLOG_ISSUES;
    return {
      shouldDiscover: openAiBacklogCount < max,
      reason: `${openAiBacklogCount}/${max}`,
    };
  }
}
