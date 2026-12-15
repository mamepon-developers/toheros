import type {
  CountVo,
  FlagVo,
  IssueNumber,
  PullRequestNumber,
  RateVo,
  TextVo,
  UsdCostVo,
} from "../vo/index.ts";
import type { ClaudeUsageRecordDto } from "./ClaudeUsageDto.ts";

/** 工程別コスト。stage は Decompose / Spec / Implement / Review / Revise / Other（判別不能）。 */
export interface CostDashboardStageCostDto {
  readonly stage: TextVo;
  readonly totalCostUsd: UsdCostVo;
}

/** 1 回の Workflow Run のメタデータとパース済み [claude-usage] レコード。 */
export interface CostDashboardRunDto {
  readonly runId: CountVo;
  /** ISO 8601 日時。実行日（UTC の YYYY-MM-DD）で期間判定する。 */
  readonly createdAt: TextVo;
  readonly headBranch: TextVo;
  readonly workflowName: TextVo;
  readonly records: readonly ClaudeUsageRecordDto[];
}

/** Issue 親子関係（子 Issue 番号 -> 親 Project 番号。親なしは null）。 */
export interface CostDashboardIssueRelationDto {
  readonly issueNumber: IssueNumber;
  readonly parentIssueNumber: IssueNumber | null;
}

export interface CostDashboardFilterDto {
  /** 実行日（YYYY-MM-DD）の下限（含む）。 */
  readonly from?: TextVo;
  /** 実行日（YYYY-MM-DD）の上限（含む）。 */
  readonly to?: TextVo;
  /** 指定時は期間を無視し、その Project 配下のライフサイクル累計を返す。 */
  readonly project?: IssueNumber;
  /** 指定時は期間を無視し、その Issue のライフサイクル累計を返す。 */
  readonly issue?: IssueNumber;
}

export interface CostDashboardBranchPatternsDto {
  readonly projectBase: TextVo;
  readonly issue: TextVo;
  readonly childIssue?: TextVo;
}

/** PR 内の個別コミット情報（コミット SHA 重複排除による日次コミット数集計用）。 */
export interface CostDashboardCommitDto {
  readonly oid: TextVo;
  /** ISO 8601 コミット日時（UTC YYYY-MM-DD で日次集計）。 */
  readonly committedAt: TextVo;
  readonly isAiAuthor: FlagVo;
}

/** PR 単位の開発アクティビティ・AI/人間関与メタデータ。 */
export interface CostDashboardPullRequestDto {
  readonly number: PullRequestNumber;
  /** ISO 8601 作成日時（UTC YYYY-MM-DD で日次集計）。 */
  readonly createdAt: TextVo;
  readonly headBranch: TextVo;
  readonly additions: CountVo;
  readonly deletions: CountVo;
  readonly isAiAuthor: FlagVo;
  readonly hasAiCommit: FlagVo;
  readonly hasHumanCommit: FlagVo;
  /** 人間によるレビューまたは人間によるマージが行われたか。 */
  readonly hasHumanReview: FlagVo;
  readonly linkedIssueNumber?: IssueNumber;
  readonly mergedAt?: TextVo | null;
  readonly commits: readonly CostDashboardCommitDto[];
}

/** Issue / 親 Project の完了状態（Project達成数・Issue消化数の期間集計用）。 */
export interface CostDashboardIssueStateDto {
  readonly issueNumber: IssueNumber;
  readonly isClosed: FlagVo;
  readonly closedAt: TextVo | null;
  readonly isProject: FlagVo;
}

/** Anthropic Usage / Cost Report API から取得した日次実測バケット（任意）。 */
export interface CostDashboardAnthropicDayDto {
  readonly date: TextVo;
  readonly totalCostUsd: UsdCostVo;
  readonly uncachedInputTokens: CountVo;
  readonly outputTokens: CountVo;
  readonly cacheReadInputTokens: CountVo;
  readonly cacheCreationInputTokens: CountVo;
}

export interface CostDashboardInputDto {
  readonly runs: readonly CostDashboardRunDto[];
  readonly relations: readonly CostDashboardIssueRelationDto[];
  readonly branchPatterns: CostDashboardBranchPatternsDto;
  readonly filter?: CostDashboardFilterDto;
  readonly pullRequests?: readonly CostDashboardPullRequestDto[];
  readonly issueStates?: readonly CostDashboardIssueStateDto[];
  readonly anthropicDaily?: readonly CostDashboardAnthropicDayDto[];
  /** 有効時は実測 [claude-usage]（および anthropicDaily）から未出力 runAgent・ログ導入前期間を予測補完する。 */
  readonly enablePrediction?: FlagVo;
}

export interface CostDashboardTotalsDto {
  readonly totalCostUsd: UsdCostVo;
  readonly runCount: CountVo;
  readonly numTurns: CountVo;
  readonly inputTokens: CountVo;
  readonly outputTokens: CountVo;
  readonly cacheReadInputTokens: CountVo;
  readonly cacheCreationInputTokens: CountVo;
  /** cacheRead / (input + cacheRead + cacheCreation)。分母 0 のとき 0。 */
  readonly cacheReadRate: RateVo;
}

export interface CostDashboardDailyDto {
  readonly date: TextVo;
  readonly totalCostUsd: UsdCostVo;
  readonly runCount: CountVo;
}

/** 日次の開発アクティビティ（PR・コミット・変更行数）と AI コスト・トークン消費・PR 4区分内訳。 */
export interface CostDashboardDailyActivityDto {
  readonly date: TextVo;
  readonly totalCostUsd: UsdCostVo;
  readonly runCount: CountVo;
  /** キャッシュなしトークン消費（inputTokens + outputTokens）。 */
  readonly uncachedTokens: CountVo;
  readonly inputTokens: CountVo;
  readonly outputTokens: CountVo;
  /** キャッシュありトークン消費（cacheReadInputTokens + cacheCreationInputTokens）。 */
  readonly cachedTokens: CountVo;
  readonly cacheReadInputTokens: CountVo;
  readonly cacheCreationInputTokens: CountVo;
  readonly pullRequestCount: CountVo;
  readonly leafPullRequestCount: CountVo;
  readonly projectPullRequestCount: CountVo;
  readonly commitCount: CountVo;
  readonly additions: CountVo;
  readonly deletions: CountVo;
  readonly changedLines: CountVo;
  /** AI のみで完了した PR 数。 */
  readonly prAiOnlyCount: CountVo;
  /** AI が開発し人間がレビュー（または人間マージ）した PR 数。 */
  readonly prAiDevHumanReviewCount: CountVo;
  /** AI と人間が共同開発した PR 数。 */
  readonly prAiAndHumanDevCount: CountVo;
  /** 人間のみが開発した PR 数。 */
  readonly prHumanOnlyCount: CountVo;
  /** 日次工程別コスト（USD）。 */
  readonly stageDecomposeUsd?: UsdCostVo;
  readonly stageSpecUsd?: UsdCostVo;
  readonly stageImplementUsd?: UsdCostVo;
  readonly stageReviewUsd?: UsdCostVo;
  readonly stageReviseUsd?: UsdCostVo;
  readonly stageOtherUsd?: UsdCostVo;
  /** 日次工程別の実経過リードタイム（秒、滞留時間込み）。 */
  readonly stageDecomposeSec?: CountVo;
  readonly stageSpecSec?: CountVo;
  readonly stageImplementSec?: CountVo;
  readonly stageReviewSec?: CountVo;
  readonly stageReviseSec?: CountVo;
  readonly stageOtherSec?: CountVo;
  /** 実測ログのみの値（推定補完との切替比較用）。 */
  readonly measuredCostUsd?: UsdCostVo;
  readonly measuredRunCount?: CountVo;
  readonly measuredUncachedTokens?: CountVo;
  readonly measuredInputTokens?: CountVo;
  readonly measuredOutputTokens?: CountVo;
  readonly measuredCachedTokens?: CountVo;
  readonly measuredCacheReadInputTokens?: CountVo;
  readonly measuredCacheCreationInputTokens?: CountVo;
  readonly measuredStageDecomposeUsd?: UsdCostVo;
  readonly measuredStageSpecUsd?: UsdCostVo;
  readonly measuredStageImplementUsd?: UsdCostVo;
  readonly measuredStageReviewUsd?: UsdCostVo;
  readonly measuredStageReviseUsd?: UsdCostVo;
  readonly measuredStageOtherUsd?: UsdCostVo;
  readonly measuredStageDecomposeSec?: CountVo;
  readonly measuredStageSpecSec?: CountVo;
  readonly measuredStageImplementSec?: CountVo;
  readonly measuredStageReviewSec?: CountVo;
  readonly measuredStageReviseSec?: CountVo;
  readonly measuredStageOtherSec?: CountVo;
}

/** ダッシュボード上部サマリ（集計期間・Project達成数・Issue消化数・行数差分・予測補完メタ情報）。 */
export interface CostDashboardPeriodSummaryDto {
  readonly periodLabel: TextVo;
  readonly completedProjectCount: CountVo;
  readonly completedIssueCount: CountVo;
  readonly totalAdditions: CountVo;
  readonly totalDeletions: CountVo;
  readonly humanAdditions?: CountVo;
  readonly humanDeletions?: CountVo;
  readonly aiAdditions?: CountVo;
  readonly aiDeletions?: CountVo;
  readonly predictedRecordCount: CountVo;
  readonly usedAnthropicApi: FlagVo;
  readonly measuredTotals: CostDashboardTotalsDto;
  readonly measuredProjectAverageCostUsd?: UsdCostVo;
  readonly measuredIssueAverageCostUsd?: UsdCostVo;
}

export interface CostDashboardIssueDto {
  readonly issueNumber: IssueNumber;
  readonly totals: CostDashboardTotalsDto;
  readonly measuredTotals?: CostDashboardTotalsDto;
  readonly commitCount?: CountVo;
  readonly additions?: CountVo;
  readonly deletions?: CountVo;
  readonly changedLines?: CountVo;
}

export interface CostDashboardProjectDto {
  readonly projectNumber: IssueNumber;
  readonly totals: CostDashboardTotalsDto;
  readonly measuredTotals?: CostDashboardTotalsDto;
  readonly stages: readonly CostDashboardStageCostDto[];
  /** 子 Issue 別（Project 自身への統合 PR 等のコストは totals にのみ含まれる）。 */
  readonly issues: readonly CostDashboardIssueDto[];
  readonly commitCount?: CountVo;
  readonly additions?: CountVo;
  readonly deletions?: CountVo;
  readonly changedLines?: CountVo;
}

export interface CostDashboardResultDto {
  readonly totals: CostDashboardTotalsDto;
  /** 工程別 USD 合計。 */
  readonly stages: readonly CostDashboardStageCostDto[];
  readonly daily: readonly CostDashboardDailyDto[];
  readonly projects: readonly CostDashboardProjectDto[];
  /** 親を持たない単体 Issue。 */
  readonly standaloneIssues: readonly CostDashboardIssueDto[];
  readonly projectAverageCostUsd: UsdCostVo;
  readonly issueAverageCostUsd: UsdCostVo;
  /** 連続カレンダー日ごとのアクティビティ・コスト・トークン・PR 開発区分内訳。 */
  readonly dailyActivity?: readonly CostDashboardDailyActivityDto[];
  /** 上部サマリ（集計期間・達成数・差分行数・実測比較情報）。 */
  readonly summary?: CostDashboardPeriodSummaryDto;
}
