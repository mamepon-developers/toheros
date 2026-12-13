import type {
  BranchName,
  IssueNumber,
} from "../../../core/entities/vo/index.ts";

export interface IBranchLogic {
  isValidBranchName(name: string): boolean;
  isValidPattern(pattern: string): boolean;
  normalizePattern(raw: unknown, fallback: string): string;
  expandPattern(pattern: string, issueNumber: IssueNumber | number): BranchName;
  /** `branches.projectBase` 形式のパターンにブランチ名が一致するか。 */
  isProjectIntegrationBranch(pattern: string, branch: string): boolean;
  /** 複数パターンを順に照合し、最初に一致したブランチ名から Issue 番号を取り出す。 */
  extractIssueNumberFromBranch(
    branchName: string,
    patterns: readonly string[],
  ): IssueNumber | null;
}
