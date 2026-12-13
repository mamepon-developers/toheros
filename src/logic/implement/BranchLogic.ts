import { injectable } from "inversify";
import { BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER } from "../../../core/entities/constants/index.ts";
import { BranchName, IssueNumber } from "../../../core/entities/vo/index.ts";
import type { IBranchLogic } from "../interfaces/IBranchLogic.ts";

const SAMPLE_ISSUE = new IssueNumber(1);

@injectable()
export class BranchLogic implements IBranchLogic {
  isValidBranchName(name: string): boolean {
    return new BranchName(name).isValid();
  }

  isProjectIntegrationBranch(pattern: string, branch: string): boolean {
    return new RegExp(`^${this.patternToRegexSource(pattern, "\\d+")}$`).test(
      branch,
    );
  }

  extractIssueNumberFromBranch(
    branchName: string,
    patterns: readonly string[],
  ): IssueNumber | null {
    for (const pattern of patterns) {
      if (
        typeof pattern !== "string" ||
        !pattern.includes(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER)
      )
        continue;
      const m = new RegExp(
        `^${this.patternToRegexSource(pattern, "(\\d+)")}$`,
      ).exec(branchName);
      const n = Number(m?.[1]);
      if (Number.isSafeInteger(n) && n > 0) return new IssueNumber(n);
    }
    return null;
  }

  private patternToRegexSource(pattern: string, replacement: string): string {
    const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return pattern
      .split(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER)
      .map(esc)
      .join(replacement);
  }

  expandPattern(
    pattern: string,
    issueNumber: IssueNumber | number,
  ): BranchName {
    const vo =
      issueNumber instanceof IssueNumber
        ? issueNumber
        : new IssueNumber(issueNumber);
    if (!vo.isValid())
      throw new Error(
        `Invalid issue number for branch name pattern: ${String(vo.getValue())}`,
      );
    if (
      typeof pattern !== "string" ||
      pattern.split(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER).length - 1 !== 1
    ) {
      throw new Error(
        `Branch name pattern must contain ${BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER} exactly once: ${String(pattern)}`,
      );
    }
    const expanded = pattern
      .split(BRANCH_PATTERN_ISSUE_NUMBER_PLACEHOLDER)
      .join(String(vo.getValue()));
    if (/\{\{|\}\}/.test(expanded))
      throw new Error(
        `Branch name pattern contains unresolved placeholder: ${pattern}`,
      );
    const branch = new BranchName(expanded);
    if (!branch.isValid())
      throw new Error(`Expanded branch name is invalid: ${expanded}`);
    return branch;
  }

  isValidPattern(pattern: string): boolean {
    try {
      return (
        typeof pattern === "string" &&
        this.expandPattern(pattern, SAMPLE_ISSUE).isValid()
      );
    } catch {
      return false;
    }
  }

  normalizePattern(raw: unknown, fallback: string): string {
    const t = typeof raw === "string" ? raw.trim() : "";
    return t && this.isValidPattern(t) ? t : fallback;
  }
}
