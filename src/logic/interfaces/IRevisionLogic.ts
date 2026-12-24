import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  ClientAppIdentityDto,
  ClientCheckRunDto,
  ClientFailedCheckRunDto,
  ClientIssueCommentDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  RevisionReplyDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  CommitSha,
  CountVo,
  FlagVo,
  ItemStateVo,
  LabelName,
  PositiveIntVo,
} from "../../../core/entities/vo/index.ts";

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

export interface IRevisionLogic {
  /** Bot を除く人間の CHANGES_REQUESTED レビュー件数。 */
  countHumanChangesRequestedReviews(
    reviews: readonly ClientPullRequestReviewDto[],
  ): number;
  selectRevisionReplyTargetComments(
    inlineComments?: readonly ClientReviewCommentDto[],
    targetReviewId?: CountVo | number | null,
  ): readonly ClientReviewCommentDto[];
  sanitizeRevisionReplies(
    replies: unknown,
    allowedIds: Iterable<number>,
  ): readonly RevisionReplyDto[];
  selectPendingRevisionReview(input: {
    readonly reviews?: readonly ClientPullRequestReviewDto[];
    readonly prComments?: readonly ClientIssueCommentDto[];
    /** 自 App の識別子。未指定（null）の場合は REVISION_SUMMARY を対応済みとみなさない（安全側）。 */
    readonly selfApp?: ClientAppIdentityDto | null;
    /** head SHA の Check Run 一覧。自 App 作成の `toheros/revision` のみ対応済み判定に使う。 */
    readonly checkRuns?: readonly ClientCheckRunDto[];
  }): ClientPullRequestReviewDto | null;
  buildRevisionSummaryComment(
    input: {
      readonly reviewerLogin?: string | null;
      readonly reviewUrl?: string | null;
      readonly iteration: number;
      readonly maxIterations: number;
      readonly commitSha: CommitSha;
      readonly summary?: string | null;
      readonly changedFiles?: readonly string[];
      readonly resumedFromWait?: boolean;
      readonly isCiFailure?: boolean;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): string;
  formatCiFailureFeedback(
    failedCheckRuns: readonly ClientFailedCheckRunDto[],
    locale?: SupportedLocale,
  ): string;
  formatReviewFeedback(
    input: {
      readonly reviews?: readonly ClientPullRequestReviewDto[];
      readonly inlineComments?: readonly ClientReviewCommentDto[];
      readonly targetReviewId?: CountVo | number | null;
      readonly locale?: SupportedLocale;
    },
    locale?: SupportedLocale,
  ): string;
  evaluateReviewRevision(
    input: {
      readonly prState: ItemStateVo | string;
      readonly prLabels: readonly (LabelName | string)[];
      readonly linkedIssueLabels?: readonly (LabelName | string)[];
      readonly reviews?: readonly ClientPullRequestReviewDto[];
      readonly inlineComments?: readonly ClientReviewCommentDto[];
      readonly targetReviewId?: CountVo | number | null;
      readonly failedCheckRuns?: readonly ClientFailedCheckRunDto[];
      readonly isCiFailureTrigger?: FlagVo | boolean;
      readonly priorRevisionCount?: CountVo | number;
      readonly maxReviewIterations?: PositiveIntVo | number;
      readonly aiLabel?: LabelName | string;
      readonly isDraft?: FlagVo | boolean;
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
}
