import type {
  BranchName,
  IssueNumber,
} from "../../../core/entities/vo/index.ts";

export interface IBranchLogic {
  isValidBranchName(name: string): boolean;
  isValidPattern(pattern: string): boolean;
  normalizePattern(raw: unknown, fallback: string): string;
  expandPattern(pattern: string, issueNumber: IssueNumber | number): BranchName;
  extractIssueNumberFromBranch(
    branchName: string,
    patterns: readonly string[],
  ): IssueNumber | null;
}
