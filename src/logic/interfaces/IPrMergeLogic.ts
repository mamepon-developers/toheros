import type { WaitReasonCategory } from "../../../core/entities/constants/WaitReasonConst.ts";
import type {
  AiLoopConfigDto,
  ChildDiscoveryAcceptanceDto,
  ClientAppIdentityDto,
  ClientCheckRunDto,
  ClientFailedCheckRunDto,
  ClientIssueCommentDto,
  ClientPullRequestFileDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
  DiscoveredFromChildrenConfigDto,
  Gate3AutoMergeDecisionDto,
  LoopConfigDto,
  MergeConflictActionDto,
  ParentDiscoveryQuotaDecisionDto,
  ReleasePromotionDecisionDto,
  RepositoryHierarchyConfigDto,
  RevisionReplyDto,
  RiskMatrixDto,
} from "../../../core/entities/dto/index.ts";
import type { SupportedLocale } from "../../../core/entities/i18n/index.ts";
import type {
  BodyVo,
  BranchName,
  BranchPatternVo,
  CommitSha,
  CountVo,
  FlagVo,
  HeadCiStateValue,
  HeadCiStateVo,
  IssueNumber,
  ItemStateVo,
  LabelName,
  PositiveIntVo,
  RepositorySlug,
  RiskMatrixPlain,
  TagBranchPatternVo,
  TextVo,
  TitleVo,
} from "../../../core/entities/vo/index.ts";
import type { RiskFloorInput } from "./IRiskLogic.ts";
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
export type LoopMergeTriggerKind =
  | "child_to_project_base"
  | "single_to_tag"
  | "project_to_tag";

export type DiscoveryQuotaDecisionDto = {
  readonly shouldDiscover: boolean;
  readonly reason: string;
};
export type Gate3AutoMergeInputDto = {
  readonly gate3: {
    readonly enabled?: FlagVo | boolean;
    readonly riskMatrix?: RiskMatrixDto | RiskMatrixPlain;
    /** 0 または null は無制限 */
    readonly maxChangedFiles?: PositiveIntVo | number | null;
    /** 0 または null は無制限 */
    readonly maxChangedLines?: PositiveIntVo | number | null;
    /** true の場合、base が親 Project 統合ブランチの PR（子 PR）を除外する（既定 false）。 */
    readonly excludeProjectChildPr?: FlagVo | boolean;
  };
  readonly prLabels: readonly (LabelName | string)[];
  /** リンク先 Issue のラベル（Impact / Severity の判定元。未指定は空配列扱い） */
  readonly linkedIssueLabels?: readonly (LabelName | string)[];
  readonly changedFiles: number;
  readonly changedLines: number;
  /** 指定時は `testDirs` 配下を除外して変更ファイル数・行数を算出する。 */
  readonly changedFileStats?: ReadonlyArray<
    | ClientPullRequestFileDto
    | {
        readonly filename: TextVo | string;
        readonly additions: CountVo | number;
        readonly deletions: CountVo | number;
      }
  >;
  readonly testDirs?: readonly (TextVo | string)[];
  /** パス下限。1 件以上ある場合、変更パスとの一致でラベル由来の Impact / Severity を引き上げる（`changedFileStats` 未指定は拒否）。 */
  readonly riskFloors?: readonly RiskFloorInput[];
  readonly protectedPathChanged: boolean;
  readonly mergeable: boolean | null;
  readonly mergeableState?: string | null;
  readonly ciSucceeded: boolean;
  readonly unresolvedReviewComments: number;
  readonly isParentProjectPr: boolean;
  /** base が親 Project 統合ブランチ（Project 子 PR）か。未指定は false 扱い。 */
  readonly isProjectChildPr?: boolean;
  readonly aiLabel?: LabelName | string;
  readonly isDraft?: FlagVo | boolean;
  /** リリース候補 PR 判定用（head が feature/tag-<x.y.z> パターンなら拒否）。 */
  readonly headBranch?: BranchName | string;
  readonly tagPattern?: TagBranchPatternVo | string;
};
export interface IPrMergeLogic {
  /** 最新の有効な APPROVED の commitId。後続の CHANGES_REQUESTED / DISMISSED で null に失効する。 */
  resolveLatestApprovedCommitId(
    reviews: readonly ClientPullRequestReviewDto[],
  ): CommitSha | null;
  /** Bot を除く人間の CHANGES_REQUESTED レビュー件数。 */
  countHumanChangesRequestedReviews(
    reviews: readonly ClientPullRequestReviewDto[],
  ): number;
  evaluateGate3AutoMerge(
    input: Gate3AutoMergeInputDto,
  ): Gate3AutoMergeDecisionDto;
  extractLinkedIssueNumber(
    text?: string | null,
    issueKeyPrefix?: string,
  ): IssueNumber | null;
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
  evaluateReleasePromotion(input: {
    readonly issueNumber: IssueNumber;
    readonly prState: ItemStateVo | string;
    readonly prLabels: readonly (LabelName | string)[];
    readonly linkedIssueLabels?: readonly (LabelName | string)[];
    readonly aiLabel?: LabelName | string;
    /** 信頼済み APPROVED トリガー時に検証した PR head の純粋 CI 状態（Toheros 自前 WF 除外済み）。 */
    readonly headCiState?: HeadCiStateVo | HeadCiStateValue | null;
    /** PR の head ブランチ（リリース候補 PR `feature/tag-*` の自動マージ拒否に使用）。 */
    readonly headBranch?: BranchName | string;
    /** リリース候補ブランチパターン（既定 `feature/tag-{{VERSION}}`）。 */
    readonly tagPattern?: TagBranchPatternVo | string;
    /** 親 TaskGroup / ProjectGroup 統合 PR（`branches.projectBase`）か。 */
    readonly isProjectIntegrationPr?: FlagVo | boolean;
    readonly isDraft?: FlagVo | boolean;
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
    readonly tagPattern?: TagBranchPatternVo | string;
  }): boolean;
  /**
   * マージされた PR が `deploy-and-loop` 起票トリガー 3 種（①統合ブランチへの子 PR、②tag ブランチへの単体 PR、③tag ブランチへの統合 PR）のいずれかに該当するか分類する。
   */
  classifyLoopMergeTrigger(input: {
    readonly headBranch?: BranchName | string | null;
    readonly baseBranch?: BranchName | string | null;
    readonly defaultBranch?: BranchName | string | null;
    readonly projectBasePattern?: BranchPatternVo | TextVo | string | null;
    readonly tagPattern?: TagBranchPatternVo | string | null;
  }): LoopMergeTriggerKind | null;
  /** 発見元の行（`Discovered-From: <owner>/<repo>`）を先頭に持つ起票用の本文を生成する。 */
  buildDiscoveredIssueBody(
    body: BodyVo | string,
    source: RepositorySlug,
  ): string;
  /** 本文の最初の発見元行からリポジトリを抽出する。HTML コメント内は対象外。 */
  extractDiscoveredFrom(body?: BodyVo | string | null): RepositorySlug | null;
  /** 発見元が `source`（大文字小文字は区別しない）である本文の件数。 */
  countIssuesDiscoveredFrom(
    bodies: readonly (BodyVo | string | null | undefined)[],
    source: RepositorySlug,
  ): number;
  /** 有効な発見元（`Discovered-From`）を持つ本文の合計件数（1 Issue につき 1 件）。 */
  countDiscoveredIssues(
    bodies: readonly (BodyVo | string | null | undefined)[],
  ): number;
  /** 前後の空白・連続する空白・大文字小文字を正規化して、既存タイトルとの重複を判定する。 */
  isDuplicateIssueTitle(
    title: TitleVo | TextVo | string,
    existingTitles: readonly (TitleVo | TextVo | string)[],
  ): boolean;
  /** 起票先（`repositories.parents` の先頭。未設定・空配列なら自リポジトリ）。 */
  /**
   * 子リポジトリからの起票を親設定で受け入れるか判定する。
   * `parentConfig` は正規化済みの親設定で、読めない場合は `null`。
   */
  evaluateChildDiscoveryAcceptance(
    parentConfig: Pick<AiLoopConfigDto, "loop" | "repositories"> | null,
    child: RepositorySlug,
  ): ChildDiscoveryAcceptanceDto;
  resolveDiscoveryTargetRepository(
    repositories: Pick<RepositoryHierarchyConfigDto, "parents"> | undefined,
    self: RepositorySlug,
  ): RepositorySlug;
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
    /** 3 種の PR マージトリガーに合致した実行か。 */
    readonly mergeTriggerMatched?: boolean;
  }): DiscoveryQuotaDecisionDto;
  /**
   * 子から親への起票上限（子の上限・親の `maxOpenPerChild`・親の `maxOpenTotal`）を判定する副作用のない関数。
   * 各上限を対応する件数と個別に比較し、残り件数と到達した上限の一覧を返す。
   */
  evaluateParentDiscoveryQuota(input: {
    readonly childMaxOpenIssues?: CountVo | number | null;
    readonly parentDiscoveredFromChildren?:
      | Partial<DiscoveredFromChildrenConfigDto>
      | {
          readonly maxOpenPerChild?: CountVo | number | null;
          readonly maxOpenTotal?: CountVo | number | null;
        }
      | null;
    readonly openPerChildCount: CountVo | number;
    readonly openTotalCount: CountVo | number;
  }): ParentDiscoveryQuotaDecisionDto;
}
