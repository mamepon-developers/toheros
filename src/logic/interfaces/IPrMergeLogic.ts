import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  LoopConfigDto,
  ReleasePromotionDecisionDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  BranchName,
  FlagVo,
  IssueNumber,
  ItemStateVo,
  LabelName,
  PositiveIntVo,
  RiskMatrixPlain,
  TextVo,
} from "../../../core/entities/vo/index.ts";
import type { IssueCommentInputDto } from "./IKanbanLogic.ts";
export type PullRequestReviewInputDto = {
  readonly id: number;
  readonly state?: string | null;
  readonly body?: string | null;
  readonly submitted_at?: string | null;
  readonly html_url?: string | null;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
};
export type PullRequestInlineCommentInputDto = {
  readonly id: number;
  readonly pull_request_review_id?: number | null;
  readonly in_reply_to_id?: number | null;
  readonly path: string;
  readonly line?: number | null;
  readonly original_line?: number | null;
  readonly diff_hunk?: string | null;
  readonly body: string;
  readonly user?: {
    readonly login?: string | null;
    readonly type?: string | null;
  };
};
export type RevisionReplyDto = {
  readonly comment_id: number;
  readonly reply: string;
};
export type ReviewRevisionDecisionDto = {
  readonly shouldRevise: boolean;
  readonly escalateToWait: boolean;
  readonly iteration: number;
  readonly maxIterations: number;
  readonly feedbackMarkdown: string;
  readonly reason: string;
};
export type RevisionDecisionEvaluationDto = {
  readonly action: "think" | "wait" | "skip";
  readonly waitReason: WaitReasonCategory | null;
  readonly reason: string;
};
export type MergeConflictActionDto = {
  readonly action: "merge_direct" | "rebase_and_merge" | "escalate_wait";
  readonly reason: string;
};
export type DiscoveryQuotaDecisionDto = {
  readonly shouldDiscover: boolean;
  readonly reason: string;
};
export type Gate3ReasonCode =
  | "ok"
  | "disabled"
  | "missing_ai_label"
  | "missing_eligible_label"
  | "blocked_label"
  | "wait_label"
  | "missing_risk_labels"
  | "risk_not_allowed"
  | "too_many_files"
  | "too_many_lines"
  | "protected_path_changed"
  | "ci_not_success"
  | "not_mergeable"
  | "dirty"
  | "unresolved_review_comments"
  | "parent_project_pr";
export type Gate3AutoMergeInputDto = {
  readonly gate3: {
    readonly enabled?: FlagVo | boolean;
    readonly riskMatrix?: RiskMatrixDto | RiskMatrixPlain;
    /** 0 または null は無制限 */
    readonly maxChangedFiles?: PositiveIntVo | number | null;
    /** 0 または null は無制限 */
    readonly maxChangedLines?: PositiveIntVo | number | null;
  };
  readonly prLabels: readonly (LabelName | string)[];
  readonly changedFiles: number;
  readonly changedLines: number;
  readonly protectedPathChanged: boolean;
  readonly mergeable: boolean | null;
  readonly mergeableState?: string | null;
  readonly ciSucceeded: boolean;
  readonly unresolvedReviewComments: number;
  readonly isParentProjectPr: boolean;
  readonly aiLabel?: LabelName | string;
};
export type Gate3AutoMergeDecisionDto = {
  readonly shouldMerge: boolean;
  readonly reasonCode: Gate3ReasonCode;
};
export interface IPrMergeLogic {
  evaluateGate3AutoMerge(
    input: Gate3AutoMergeInputDto,
  ): Gate3AutoMergeDecisionDto;
  extractLinkedIssueNumber(
    text?: string | null,
    issueKeyPrefix?: string,
  ): IssueNumber | null;
  selectRevisionReplyTargetComments(
    inlineComments?: readonly PullRequestInlineCommentInputDto[],
    targetReviewId?: number | null,
  ): readonly PullRequestInlineCommentInputDto[];
  sanitizeRevisionReplies(
    replies: unknown,
    allowedIds: Iterable<number>,
  ): readonly RevisionReplyDto[];
  selectPendingRevisionReview(input: {
    readonly reviews?: readonly PullRequestReviewInputDto[];
    readonly prComments?: readonly IssueCommentInputDto[];
  }): PullRequestReviewInputDto | null;
  buildRevisionSummaryComment(
    input: {
      readonly reviewerLogin?: string | null;
      readonly reviewUrl?: string | null;
      readonly iteration: number;
      readonly maxIterations: number;
      readonly commitSha: string;
      readonly summary?: string | null;
      readonly changedFiles?: readonly string[];
      readonly resumedFromWait?: boolean;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): string;
  formatReviewFeedback(
    input: {
      readonly reviews?: readonly PullRequestReviewInputDto[];
      readonly inlineComments?: readonly PullRequestInlineCommentInputDto[];
      readonly targetReviewId?: number | null;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): string;
  evaluateReviewRevision(
    input: {
      readonly prState: ItemStateVo | string;
      readonly prLabels: readonly (LabelName | string)[];
      readonly linkedIssueLabels?: readonly (LabelName | string)[];
      readonly reviews?: readonly PullRequestReviewInputDto[];
      readonly inlineComments?: readonly PullRequestInlineCommentInputDto[];
      readonly targetReviewId?: number | null;
      readonly maxReviewIterations?: PositiveIntVo | number;
      readonly aiLabel?: LabelName | string;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): ReviewRevisionDecisionDto;
  /** 既存の `evaluateReviewRevision` 結果と `revise-decider` 出力を統合する（安全側優先）。 */
  evaluateRevisionDecision(input: {
    readonly revision: ReviewRevisionDecisionDto;
    readonly decision?: {
      readonly proceed?: boolean | null;
      readonly needs_human_decision?: boolean | null;
      readonly reason?: string | null;
    } | null;
  }): RevisionDecisionEvaluationDto;
  evaluateReleasePromotion(input: {
    readonly issueNumber: IssueNumber;
    readonly prState: ItemStateVo | string;
    readonly prLabels: readonly (LabelName | string)[];
    readonly linkedIssueLabels?: readonly (LabelName | string)[];
    readonly aiLabel?: LabelName | string;
    readonly locale?: SupportedLocale;
  }): ReleasePromotionDecisionDto;
  evaluateMergeConflictAction(
    input: {
      readonly mergeable?: boolean | null;
      readonly mergeableState?: string | null;
      readonly autoRebaseOnConflict?: FlagVo | boolean;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): MergeConflictActionDto;
  canAttemptAiConflictResolution(
    input: {
      readonly conflictedFiles: readonly string[];
      readonly protectedGlobs?: readonly (TextVo | string)[];
      readonly hasAnthropicAuth: boolean;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): { readonly allowed: boolean; readonly reason: string };
  hasUnresolvedConflictMarkers(content: string): boolean;
  /**
   * `git diff --name-only` の出力（改行区切り）から `protectedGlobs` に一致する変更ファイルを返す。
   * AI が保護領域（`.github/**` 等）を変更した差分を push 前に検出するために使う。
   */
  findProtectedPathChanges(
    nameOnlyDiffOutput: string,
    protectedGlobs: readonly (TextVo | string)[],
  ): readonly string[];
  shouldExplicitlyCloseLinkedIssueAfterMerge(input: {
    readonly baseBranch: BranchName | string;
    readonly defaultBranch: BranchName | string;
  }): boolean;
  evaluateDiscoveryQuota(input: {
    readonly loopConfig?:
      | Partial<LoopConfigDto>
      | {
          readonly enabled?: LoopConfigDto["enabled"] | boolean;
          readonly maxOpenAiBacklogIssues?:
            | LoopConfigDto["maxOpenAiBacklogIssues"]
            | number;
          readonly discoverOnPush?:
            | NonNullable<LoopConfigDto["discoverOnPush"]>
            | boolean;
          readonly focusAreas?: LoopConfigDto["focusAreas"] | readonly string[];
        };
    readonly openAiBacklogCount?: number;
    /** 探索専用実行か。`releasedCount` と併せて省略した場合は従来どおり（クォータのみで判定）。 */
    readonly discoverOnly?: boolean;
    /** 今回の実行でリリース完了した AI Issue 数。 */
    readonly releasedCount?: number;
  }): DiscoveryQuotaDecisionDto;
}
