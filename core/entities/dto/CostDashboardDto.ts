import type { ClaudeUsageRecordDto } from "./ClaudeUsageDto.ts";

/** 工程名。判別不能な場合は Other。 */
export type CostDashboardStage =
  | "Decompose"
  | "Spec"
  | "Implement"
  | "Review"
  | "Revise"
  | "Other";

/** 1 回の Workflow Run のメタデータとパース済み [claude-usage] レコード。 */
export interface CostDashboardRunDto {
  readonly runId: number;
  /** ISO 8601 日時。実行日（UTC の YYYY-MM-DD）で期間判定する。 */
  readonly createdAt: string;
  readonly headBranch: string;
  readonly workflowName: string;
  readonly records: readonly ClaudeUsageRecordDto[];
}

/** Issue 親子関係（子 Issue 番号 -> 親 Project 番号。親なしは null）。 */
export interface CostDashboardIssueRelationDto {
  readonly issueNumber: number;
  readonly parentIssueNumber: number | null;
}

export interface CostDashboardFilterDto {
  /** 実行日（YYYY-MM-DD）の下限（含む）。 */
  readonly from?: string;
  /** 実行日（YYYY-MM-DD）の上限（含む）。 */
  readonly to?: string;
  /** 指定時は期間を無視し、その Project 配下のライフサイクル累計を返す。 */
  readonly project?: number;
  /** 指定時は期間を無視し、その Issue のライフサイクル累計を返す。 */
  readonly issue?: number;
}

export interface CostDashboardBranchPatternsDto {
  readonly projectBase: string;
  readonly issue: string;
  readonly childIssue?: string;
}

export interface CostDashboardInputDto {
  readonly runs: readonly CostDashboardRunDto[];
  readonly relations: readonly CostDashboardIssueRelationDto[];
  readonly branchPatterns: CostDashboardBranchPatternsDto;
  readonly filter?: CostDashboardFilterDto;
}

export interface CostDashboardTotalsDto {
  readonly totalCostUsd: number;
  readonly runCount: number;
  readonly numTurns: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly cacheCreationInputTokens: number;
  /** cacheRead / (input + cacheRead + cacheCreation)。分母 0 のとき 0。 */
  readonly cacheReadRate: number;
}

export interface CostDashboardDailyDto {
  readonly date: string;
  readonly totalCostUsd: number;
  readonly runCount: number;
}

export interface CostDashboardIssueDto {
  readonly issueNumber: number;
  readonly totals: CostDashboardTotalsDto;
}

export interface CostDashboardProjectDto {
  readonly projectNumber: number;
  readonly totals: CostDashboardTotalsDto;
  readonly stages: Readonly<Record<CostDashboardStage, number>>;
  /** 子 Issue 別（Project 自身への統合 PR 等のコストは totals にのみ含まれる）。 */
  readonly issues: readonly CostDashboardIssueDto[];
}

export interface CostDashboardResultDto {
  readonly totals: CostDashboardTotalsDto;
  /** 工程別 USD 合計。 */
  readonly stages: Readonly<Record<CostDashboardStage, number>>;
  readonly daily: readonly CostDashboardDailyDto[];
  readonly projects: readonly CostDashboardProjectDto[];
  /** 親を持たない単体 Issue。 */
  readonly standaloneIssues: readonly CostDashboardIssueDto[];
  readonly projectAverageCostUsd: number;
  readonly issueAverageCostUsd: number;
}
