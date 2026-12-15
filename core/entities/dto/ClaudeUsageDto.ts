import type {
  CountVo,
  IssueNumber,
  PullRequestNumber,
  TextVo,
  UsdCostVo,
} from "../vo/index.ts";

/** [claude-usage] に付与する開発単位コンテキスト。すべて任意。stage は Decompose / Spec / Implement / Review / Revise。 */
export interface ClaudeUsageContextDto {
  readonly stage?: TextVo;
  readonly issueNumber?: IssueNumber;
  readonly parentIssueNumber?: IssueNumber;
  readonly pullRequestNumber?: PullRequestNumber;
}

/** [claude-usage] 1 行をパースした結果。欠落項目は undefined。 */
export interface ClaudeUsageRecordDto {
  readonly prompt: TextVo;
  readonly totalCostUsd?: UsdCostVo;
  readonly numTurns?: CountVo;
  readonly durationMs?: CountVo;
  readonly inputTokens?: CountVo;
  readonly outputTokens?: CountVo;
  readonly cacheCreationInputTokens?: CountVo;
  readonly cacheReadInputTokens?: CountVo;
  readonly stage?: TextVo;
  readonly model?: TextVo;
  readonly effort?: TextVo;
  readonly issueNumber?: IssueNumber;
  readonly parentIssueNumber?: IssueNumber;
  readonly pullRequestNumber?: PullRequestNumber;
}
