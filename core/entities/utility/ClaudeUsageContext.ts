import { BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER } from "../constants/index.ts";
import type { ClaudeUsageContextDto } from "../dto/index.ts";
import { IssueNumber, type PullRequestNumber, TextVo } from "../vo/index.ts";

/** [claude-usage] の stage 名。 */
export type ClaudeUsageStage =
  | "Decompose"
  | "Spec"
  | "Implement"
  | "Review"
  | "Revise";

/** 判明している項目のみを設定した usageContext を組み立てる（未判明は省略）。 */
export function buildClaudeUsageContext(input: {
  readonly stage: ClaudeUsageStage;
  readonly issue?: IssueNumber | null;
  readonly parentIssue?: IssueNumber | null;
  readonly pullRequest?: PullRequestNumber | null;
}): ClaudeUsageContextDto {
  return {
    stage: new TextVo(input.stage),
    ...(input.issue ? { issueNumber: input.issue } : {}),
    ...(input.parentIssue ? { parentIssueNumber: input.parentIssue } : {}),
    ...(input.pullRequest ? { pullRequestNumber: input.pullRequest } : {}),
  };
}

/** ブランチ名が統合ブランチパターン（例 `feature/base-issue-{{ISSUE_NUMBER}}`）に一致すれば親 Project 番号を返す。 */
export function extractProjectNumberFromBranch(
  pattern: string | undefined,
  branch: string,
): IssueNumber | null {
  if (!pattern?.includes(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER)) return null;
  const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    source = pattern
      .split(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER)
      .map(esc)
      .join("(\\d+)"),
    n = Number(new RegExp(`^${source}$`).exec(branch)?.[1]);
  return Number.isSafeInteger(n) && n > 0 ? new IssueNumber(n) : null;
}

/**
 * PR 起点の Review / Revise 用 usageContext。統合 PR（projectBase 一致）は親 Project 番号を
 * issue / parentIssue に設定し、それ以外は紐付き Issue を issue とする（親は判明時のみ）。
 */
export function buildPrClaudeUsageContext(input: {
  readonly stage: "Review" | "Revise";
  readonly pullRequestNumber: PullRequestNumber;
  readonly headBranch: string;
  readonly projectBasePattern?: string;
  readonly linkedIssueNumber?: IssueNumber | null;
  readonly parentIssueNumber?: IssueNumber | null;
}): ClaudeUsageContextDto {
  const project = extractProjectNumberFromBranch(
    input.projectBasePattern,
    input.headBranch,
  );
  if (project) {
    return buildClaudeUsageContext({
      stage: input.stage,
      issue: project,
      parentIssue: project,
      pullRequest: input.pullRequestNumber,
    });
  }
  return buildClaudeUsageContext({
    stage: input.stage,
    issue: input.linkedIssueNumber,
    parentIssue: input.parentIssueNumber,
    pullRequest: input.pullRequestNumber,
  });
}
