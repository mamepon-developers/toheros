import type {
  AdvanceParentProjectActionVo,
  AutoMergeGate3OutcomeVo,
  BodyVo,
  BranchName,
  CommitSha,
  CountVo,
  DecomposeProjectOutcomeVo,
  EvaluateGateOutcomeVo,
  FlagVo,
  Gate3ReasonCodeVo,
  GitAuthorVo,
  HeadCiStateVo,
  ImplementOutcomeVo,
  ImplementPrepareOutcomeVo,
  IssueNumber,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  Nullable,
  PositiveIntVo,
  PromoteReleaseOutcomeVo,
  PromoteReleasePrepareOutcomeVo,
  PullRequestMergeableStateVo,
  PullRequestNumber,
  RepositorySlug,
  RevisePrOutcomeVo,
  RevisePrPrepareOutcomeVo,
  RiskImpact,
  RiskSeverity,
  TaskCategoryVo,
  TextVo,
  TranslateReadmeOutcomeVo,
  VersionBumpVo,
  WriteSpecOutcomeVo,
} from "../vo/index.ts";
import type { CachePlanInputDto } from "./CacheDto.ts";
import type {
  DecisionItemDto,
  RevisionSummaryDto,
} from "./ClaudeResponseDto.ts";
import type {
  ClientFailedCheckRunDto,
  ClientIssueCommentDto,
  ClientIssueEventDto,
  ClientItemStateDto,
  ClientPullRequestReviewDto,
  ClientReviewCommentDto,
} from "./ClientDto.ts";
import type { PatchArtifactDto } from "./PatchArtifactDto.ts";
import type { ThinkResultDto } from "./ThinkResultDto.ts";
import type { ToherosConfigDto } from "./ToherosConfigDto.ts";
import type {
  IssueContextDto,
  ParentProjectHierarchyDto,
  PullRequestContextDto,
} from "./WorkflowContextDto.ts";
import type { ReviewGateVerdictDto } from "./WorkflowDecisionDto.ts";

/** AdvanceParentProjectHandler の純粋データ入力コンテキスト。 */
export interface AdvanceParentProjectContextDto {
  readonly repository: RepositorySlug;
  readonly config: ToherosConfigDto;
  readonly defaultBranch: BranchName;
  readonly hierarchy: Nullable<ParentProjectHierarchyDto>;
  readonly parentEvents?: readonly ClientIssueEventDto[];
  readonly existingIntegrationPrNumber?: Nullable<PullRequestNumber>;
  readonly repoRoot?: TextVo;
  /** 親 Issue が別リポジトリにある場合のみ設定する親 Repo スラッグ（同一リポジトリなら未指定）。 */
  readonly parentRepository?: RepositorySlug;
}

/** AdvanceParentProjectHandler の実行結果。 */
export interface AdvanceParentProjectResultDto {
  readonly action: AdvanceParentProjectActionVo;
  readonly integrationPrNumber: Nullable<PullRequestNumber>;
}

/** 別リポジトリにある親 Project Issue の連携起動ターゲット。 */
export interface CrossRepoParentTargetDto {
  readonly parentRepository: RepositorySlug;
  readonly parentIssueNumber: IssueNumber;
}

/** PromoteReleaseHandler の終端結果。 */
export interface PromoteReleaseResultDto {
  readonly outcome: PromoteReleaseOutcomeVo;
  readonly rebased: FlagVo;
  readonly explicitlyClosedIssue: FlagVo;
  readonly advancedParent: FlagVo;
  readonly parentIssueNumber?: Nullable<IssueNumber>;
}

/** PromoteReleaseHandler.apply が書き込み直前に再読込した最新状態。 */
export interface PromoteReleaseLatestStateDto {
  readonly prState: ClientItemStateDto;
  readonly headSha: Nullable<CommitSha>;
  /** 最新の有効な write+ による APPROVED レビューの commitId（無ければ null）。 */
  readonly approvedCommitId: Nullable<CommitSha>;
  readonly linkedIssue: Nullable<IssueContextDto>;
  readonly prLabels?: readonly LabelName[];
  readonly prMerged?: Nullable<FlagVo>;
  readonly headCiState?: Nullable<HeadCiStateVo>;
}

/** PromoteReleaseHandler.prepare のステージ結果。 */
export interface PromoteReleasePrepareDto {
  readonly outcome: PromoteReleasePrepareOutcomeVo;
  readonly directMergeError: TextVo;
  readonly rebaseClean: FlagVo;
  readonly conflictedFiles: readonly TextVo[];
  readonly baseSha: Nullable<CommitSha>;
  readonly expectedRemote: Nullable<CommitSha>;
  readonly result: Nullable<PromoteReleaseResultDto>;
  readonly contextJson: TextVo;
  readonly lockKey?: TextVo;
  readonly parentIssueNumber?: Nullable<IssueNumber>;
  /** outcome が escalated_wait のとき apply が投稿する Wait 理由。 */
  readonly escalationReason?: Nullable<TextVo>;
}

/** PromoteReleaseHandler.mergeEligible のオプション。 */
export interface MergeEligibleOptionsDto {
  readonly allowRebase?: FlagVo;
}

/** PromoteRelease 3-job パイプライン（think / apply）の純粋データコンテキスト。 */
export interface PromoteReleaseStageContextDto {
  readonly pullRequest: PullRequestContextDto;
  readonly prState: ClientItemStateDto;
  readonly linkedIssue: Nullable<IssueContextDto>;
  readonly config: ToherosConfigDto;
  readonly defaultBranch: BranchName;
  readonly mergeable?: Nullable<FlagVo>;
  readonly mergeableState?: Nullable<PullRequestMergeableStateVo>;
  readonly prMerged?: Nullable<FlagVo>;
  readonly headCiState?: Nullable<HeadCiStateVo>;
  readonly hasAnthropicAuth?: FlagVo;
  readonly commitAuthor?: GitAuthorVo;
  readonly parentAdvanceContext?: Nullable<AdvanceParentProjectContextDto>;
  readonly runUrl?: TextVo;
  readonly cwd?: TextVo;
  readonly artifactDir?: TextVo;
  readonly thinkResult?: Nullable<ThinkResultDto>;
  readonly agentErrorMessage?: Nullable<TextVo>;
}

/** AutoMergeGate3Handler の実行結果。 */
export interface AutoMergeGate3ResultDto {
  readonly outcome: AutoMergeGate3OutcomeVo;
  readonly reasonCode: Gate3ReasonCodeVo;
  readonly release?: PromoteReleaseResultDto;
}

/** DecomposeProjectHandler の最新 Issue・階層状態スナップショット。 */
export interface DecomposeProjectLatestStateDto {
  readonly issue: IssueContextDto;
  readonly issueNodeId?: TextVo;
  readonly issueEvents: readonly ClientIssueEventDto[];
  readonly hasParent: FlagVo;
  readonly existingSubIssueCount: CountVo;
  readonly existingSubIssues?: readonly IssueContextDto[];
  readonly parentInDifferentRepository?: FlagVo;
}

/** DecomposeProjectHandler の実行結果。 */
export interface DecomposeProjectResultDto {
  readonly outcome: DecomposeProjectOutcomeVo;
  readonly createdChildNumbers: readonly IssueNumber[];
  readonly integrationBranch: Nullable<BranchName>;
}

/** DeployAndDiscoverHandler の SSH デプロイ接続設定。 */
export interface SshDeployConfigDto {
  readonly host: TextVo;
  readonly user?: TextVo;
  readonly privateKey: TextVo;
  readonly knownHosts?: TextVo;
  readonly command: TextVo;
}

/** DeployAndDiscoverHandler のリリース対象 Issue 指定。 */
export interface ReleaseTargetInputDto {
  readonly issueNumber: IssueNumber;
  readonly parentAdvanceContext?: Nullable<AdvanceParentProjectContextDto>;
}

/** DeployAndDiscover の起票先となる親リポジトリの open な Issue の状態。 */
export interface ParentDiscoveryStateDto {
  /** 自リポジトリから起票した親の open な `ai-discovered` Issue 件数。 */
  readonly openDiscoveredCount: CountVo;
  /** すべての子から起票され、親で open な `Discovered-From` 付き Issue の合計件数。 */
  readonly openTotalDiscoveredCount: CountVo;
  /** 親の全 open Issue のタイトル（新しい順）。 */
  readonly openIssueTitles: readonly TextVo[];
}

/** DeployAndDiscoverHandler の実行結果。 */
export interface DeployAndDiscoverResultDto {
  readonly releasedIssueNumbers: readonly IssueNumber[];
  readonly advancedParentCount: CountVo;
  readonly discoveredIssueNumber: Nullable<IssueNumber>;
  /** Release へ到達した子の親 Issue 番号（重複なし。親統合は advance-parent ステージが担う）。 */
  readonly parentIssueNumbers?: readonly IssueNumber[];
  /** 最新状態が既に閉じられている等で書き込みを行わなかった Issue（skipped_stale_state）。 */
  readonly skippedStaleIssueNumbers?: readonly IssueNumber[];
  /** Release / Done へ到達した子のうち別リポジトリの親 Project 一覧（重複なし）。 */
  readonly crossRepoParentTargets?: readonly CrossRepoParentTargetDto[];
}

/** EvaluateGateHandler の純粋データ入力コンテキスト。 */
export interface EvaluateGateContextDto {
  readonly pullRequest: PullRequestContextDto;
  readonly linkedIssue: Nullable<IssueContextDto>;
  readonly linkedIssueComments?: readonly ClientIssueCommentDto[];
  readonly config: ToherosConfigDto;
  readonly numstatOutput?: TextVo;
  readonly rawDiffOutput?: TextVo;
  readonly cwd?: TextVo;
  /** デフォルトブランチ（version 昇格時の tag ブランチ作成元 / base 切替可否判定）。 */
  readonly defaultBranch?: BranchName;
  readonly runUrl?: TextVo;
}

/** EvaluateGateHandler の最新状態スナップショット。 */
export interface EvaluateGateLatestStateDto {
  readonly pullRequestState: ItemStateVo;
  readonly pullRequestLabels: readonly LabelName[];
  readonly linkedIssue: Nullable<IssueContextDto>;
  readonly pullRequestDraft?: FlagVo;
}

/** EvaluateGateHandler の実行結果。 */
export interface EvaluateGateResultDto {
  readonly outcome: EvaluateGateOutcomeVo;
  /** Gate 2 で version:* を昇格した場合の昇格先（昇格なしは undefined）。 */
  readonly promotedVersionBump?: VersionBumpVo;
  readonly verdict: Nullable<ReviewGateVerdictDto>;
}

/** ImplementHandler の Wait 再開時レビュー情報。 */
export interface ImplementReviewResumeDto {
  readonly pullRequestNumber: PullRequestNumber;
  readonly targetReview: ClientPullRequestReviewDto;
  readonly inlineComments: readonly ClientReviewCommentDto[];
  readonly reviewFeedbackMarkdown: TextVo;
  readonly iteration: CountVo;
}

/** Implement 3-job パイプライン（think / apply）の純粋データコンテキスト。 */
export interface ImplementStageContextDto {
  readonly issue: IssueContextDto;
  readonly config: ToherosConfigDto;
  readonly defaultBranch: BranchName;
  readonly parentIssueNumber?: Nullable<IssueNumber>;
  readonly parentInDifferentRepository?: FlagVo;
  readonly parentLabels?: readonly LabelName[];
  readonly parentEvents?: readonly ClientIssueEventDto[];
  readonly projectBranchExists?: FlagVo;
  readonly issueComments?: readonly ClientIssueCommentDto[];
  readonly commitAuthor?: GitAuthorVo;
  readonly runUrl?: TextVo;
  readonly cwd?: TextVo;
  readonly repoRoot?: TextVo;
  readonly artifactDir?: TextVo;
}

/** Prepare 事前バンドル構築用にワークスペースから読み取った候補ファイル入力。 */
export interface FileBundleCandidateInputDto {
  readonly path: TextVo;
  readonly content: TextVo;
  readonly byteSize: CountVo;
  readonly truncatedOnRead?: FlagVo;
}

/** Prepare 事前バンドルの個別ファイル抜粋エントリ。 */
export interface FileBundleEntryDto {
  readonly path: TextVo;
  readonly excerpt: TextVo;
  readonly isExcerpted: FlagVo;
}

/** Prepare 事前バンドルの上限設定。 */
export interface FileBundleLimitsDto {
  readonly maxFiles?: Nullable<PositiveIntVo>;
  readonly maxBytesPerFile?: Nullable<PositiveIntVo>;
  readonly maxTotalBytes?: Nullable<PositiveIntVo>;
}

/** Prepare 事前バンドルの構築結果。 */
export interface FileBundleResultDto {
  readonly entries: readonly FileBundleEntryDto[];
  readonly formatted: TextVo;
}

/** ImplementHandler.prepare のステージ結果。 */
export interface ImplementPrepareDto {
  readonly outcome: ImplementPrepareOutcomeVo;
  readonly workingBranch: Nullable<BranchName>;
  readonly baseBranch: Nullable<BranchName>;
  readonly isProjectBranch: FlagVo;
  readonly lockKey: TextVo;
  readonly baseSha: Nullable<CommitSha>;
  readonly expectedRemote: Nullable<CommitSha>;
  readonly resume: Nullable<ImplementReviewResumeDto>;
  readonly resumeDiff: TextVo;
  readonly currentIssueBody: BodyVo;
  readonly pullRequestNumber?: Nullable<PullRequestNumber>;
  readonly contextJson: TextVo;
  /** Prepare で Issue 仕様書内の候補パスから事前抽出した型定義・シグネチャ抜粋バンドル。 */
  readonly fileBundle?: TextVo;
  readonly parentIssueNumber?: Nullable<IssueNumber>;
  /** outcome が escalate_wait のとき apply が適用する Wait 理由・遷移先。 */
  readonly escalationReason?: Nullable<TextVo>;
  readonly escalationStatus?: Nullable<KanbanStatus>;
  readonly escalationWaitReason?: Nullable<TextVo>;
  readonly escalationDecisionItems?: readonly DecisionItemDto[];
  /** Decide ステージ（outcome=wait）で停止した場合に true。 */
  readonly escalationFromDecide?: FlagVo;
  /** Decide ステージ（proceed）で統合された実質リスク・タスク種別と根拠（上方向反映・動的ルーティング用）。 */
  readonly decidedFromGate?: FlagVo;
  readonly decidedTaskCategory?: Nullable<TaskCategoryVo>;
  readonly decidedImpact?: Nullable<RiskImpact>;
  readonly decidedSeverity?: Nullable<RiskSeverity>;
  readonly decidedRiskReason?: Nullable<TextVo>;
  readonly decidedCandidatePaths?: readonly TextVo[];
}

/** ImplementHandler.think の出力成果物。 */
export interface ImplementThinkOutputDto {
  readonly artifact: PatchArtifactDto;
  readonly thinkResult: ThinkResultDto;
  readonly resultJson: TextVo;
  readonly verifiedChecklistIndices?: readonly CountVo[];
  readonly unmetRequiredIndices?: readonly CountVo[];
  readonly qualityGateErrorMessage?: Nullable<TextVo>;
  readonly agentErrorMessage?: Nullable<TextVo>;
  readonly revisionSummary?: Nullable<RevisionSummaryDto>;
}

/** ImplementHandler の終端結果。 */
export interface ImplementResultDto {
  readonly outcome: ImplementOutcomeVo;
  readonly pullRequestNumber: Nullable<PullRequestNumber>;
  readonly workingBranch: Nullable<BranchName>;
  readonly baseBranch: Nullable<BranchName>;
  readonly resumedFromWait?: FlagVo;
  readonly commitSha?: CommitSha;
}

/** ResolveCacheHandler の純粋データ入力コンテキスト。 */
export interface ResolveCacheContextDto extends CachePlanInputDto {
  readonly outputFilePath?: TextVo;
}

/** RevisePrHandler の純粋データ入力コンテキスト。 */
export interface RevisePrContextDto {
  readonly pullRequest: PullRequestContextDto;
  readonly prState: ClientItemStateDto;
  readonly linkedIssue: Nullable<IssueContextDto>;
  readonly linkedIssueComments?: readonly ClientIssueCommentDto[];
  readonly config: ToherosConfigDto;
  readonly reviews: readonly ClientPullRequestReviewDto[];
  readonly inlineComments: readonly ClientReviewCommentDto[];
  readonly targetReviewId?: Nullable<CountVo>;
  /** PR head 上で失敗している外部 CI Check Run の要約一覧（Toheros 自身の実行は除外済み）。 */
  readonly failedCheckRuns?: readonly ClientFailedCheckRunDto[];
  /** `workflow_run.completed`（CI 失敗）を契機に起動された実行か。 */
  readonly isCiFailureTrigger?: FlagVo;
  /** 当該 PR でこれまでに完了した修正往復（`<!-- toheros:revision-summary -->`）の回数。 */
  readonly priorRevisionCount?: CountVo;
  readonly commitAuthor?: GitAuthorVo;
  readonly runUrl?: TextVo;
  readonly cwd?: TextVo;
  readonly artifactDir?: TextVo;
  readonly revisionSummary?: Nullable<RevisionSummaryDto>;
  readonly thinkResult?: Nullable<ThinkResultDto>;
  readonly verifiedChecklistIndices?: readonly CountVo[];
  readonly unmetRequiredIndices?: readonly CountVo[];
  readonly qualityGateErrorMessage?: Nullable<TextVo>;
  readonly agentErrorMessage?: Nullable<TextVo>;
}

/** apply 直前に再読込した PR / 紐付き Issue の最新状態。 */
export interface RevisePrLatestStateDto {
  readonly prState: ClientItemStateDto;
  readonly headSha: Nullable<CommitSha>;
  readonly linkedIssue: Nullable<IssueContextDto>;
}

/** RevisePrHandler.prepare のステージ結果。 */
export interface RevisePrPrepareDto {
  readonly outcome: RevisePrPrepareOutcomeVo;
  readonly iteration: CountVo;
  readonly maxIterations: CountVo;
  readonly feedbackMarkdown: TextVo;
  readonly expectedRemote: Nullable<CommitSha>;
  readonly contextJson: TextVo;
  readonly lockKey?: TextVo;
  readonly parentIssueNumber?: Nullable<IssueNumber>;
  /** outcome が escalated_wait のとき apply が投稿する Wait 理由。 */
  readonly escalationReason?: Nullable<TextVo>;
  readonly escalationWaitReason?: Nullable<TextVo>;
  readonly escalationDecisionItems?: readonly DecisionItemDto[];
  /** Decide ステージ（outcome=wait）で停止した場合に true。 */
  readonly escalationFromDecide?: FlagVo;
  /** Decide ステージ（proceed）で統合された実質リスク・タスク種別と根拠（上方向反映・動的ルーティング用）。 */
  readonly decidedFromGate?: FlagVo;
  readonly decidedTaskCategory?: Nullable<TaskCategoryVo>;
  readonly decidedImpact?: Nullable<RiskImpact>;
  readonly decidedSeverity?: Nullable<RiskSeverity>;
  readonly decidedRiskReason?: Nullable<TextVo>;
  readonly decidedCandidatePaths?: readonly TextVo[];
}

/** RevisePrHandler.apply の結果。 */
export interface RevisePrApplyResultDto {
  readonly outcome: RevisePrOutcomeVo;
  readonly iteration: CountVo;
  readonly commitSha: Nullable<CommitSha>;
}

/** RevisePrHandler の終端結果。 */
export interface RevisePrResultDto {
  readonly outcome: RevisePrOutcomeVo;
  readonly iteration: CountVo;
}

/** 関連 PR がマージ済みなのに `status:wait` のまま残っている同期対象 Issue。 */
export interface StaleWaitMergedIssueDto {
  readonly issue: IssueContextDto;
  readonly hasParent: FlagVo;
  readonly subIssueCount: CountVo;
}

/** SyncKanbanHandler の実行結果。 */
export interface SyncKanbanResultDto {
  readonly synced: FlagVo;
  readonly status: Nullable<KanbanStatus>;
  readonly advancedParent: FlagVo;
  /** 子が Release に達し、親が単一解決できた場合の親 Issue 番号（親統合は advance-parent ステージが担う）。 */
  readonly parentIssueNumber?: Nullable<IssueNumber>;
  /** workflow_dispatch 等で親 Repo の advance-parent を起動する際の親 Repo スラッグ。 */
  readonly parentRepository?: Nullable<RepositorySlug>;
  /** 子が Release / Done に達し、親が別リポジトリにある場合の連携起動ターゲット。 */
  readonly crossRepoParentTarget?: Nullable<CrossRepoParentTargetDto>;
  /** 関連 PR マージ済み検知により `Wait` から `Release` / `Done` へ同期された Issue 番号一覧。 */
  readonly syncedWaitMergedIssueNumbers?: readonly IssueNumber[];
}

/** TranslateReadmeHandler の純粋データ入力コンテキスト。 */
export interface TranslateReadmeContextDto {
  readonly config: ToherosConfigDto;
  readonly beforeSha: CommitSha;
  readonly headSha: CommitSha;
  readonly readmePath: TextVo;
  readonly englishReadmePath: TextVo;
}

/** TranslateReadmeHandler の実行結果。 */
export interface TranslateReadmeResultDto {
  readonly outcome: TranslateReadmeOutcomeVo;
  readonly fullTranslation: FlagVo;
}

/** WriteSpecHandler の最新 Issue 状態スナップショット。 */
export interface WriteSpecLatestStateDto {
  readonly issue: IssueContextDto;
  readonly hasParent: FlagVo;
  readonly subIssueCount: CountVo;
  readonly parentInDifferentRepository?: FlagVo;
  readonly issueEvents?: readonly ClientIssueEventDto[];
}

/** WriteSpecHandler の実行結果。 */
export interface WriteSpecResultDto {
  readonly outcome: WriteSpecOutcomeVo;
  readonly status: Nullable<KanbanStatus>;
}

/** implement-think ステージ入力。 */
export interface ImplementThinkStageInputDto {
  readonly context: ImplementStageContextDto;
  readonly prepared: ImplementPrepareDto;
}

/** implement-apply ステージ入力。 */
export interface ImplementApplyStageInputDto {
  readonly context: ImplementStageContextDto;
  readonly prepared: ImplementPrepareDto;
  readonly thought: Nullable<ImplementThinkOutputDto>;
  readonly thinkFailedReason?: Nullable<TextVo>;
}

/** revise-pr-think ステージ入力。 */
export interface RevisePrThinkStageInputDto {
  readonly context: RevisePrContextDto;
  readonly prepared: RevisePrPrepareDto;
}

/** revise-pr-apply ステージ入力。 */
export interface RevisePrApplyStageInputDto {
  readonly context: RevisePrContextDto;
  readonly prepared: RevisePrPrepareDto;
  readonly patch: Nullable<PatchArtifactDto>;
  readonly thinkFailedReason?: Nullable<TextVo>;
}

/** promote-release-think ステージ入力。 */
export interface PromoteReleaseThinkStageInputDto {
  readonly context: PromoteReleaseStageContextDto;
  readonly prepared: PromoteReleasePrepareDto;
}

/** promote-release-apply ステージ入力。 */
export interface PromoteReleaseApplyStageInputDto {
  readonly context: PromoteReleaseStageContextDto;
  readonly prepared: PromoteReleasePrepareDto;
  readonly patch: Nullable<PatchArtifactDto>;
  readonly thinkFailedReason?: Nullable<TextVo>;
}
