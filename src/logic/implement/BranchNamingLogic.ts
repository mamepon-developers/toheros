import { inject, injectable } from "inversify";
import {
  DEFAULT_ISSUE_BRANCH_PATTERN,
  DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
} from "../../../core/entities/constants/index.ts";
import {
  type BranchName,
  type BranchPatternVo,
  type IssueNumber,
  KanbanStatus,
} from "../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { IBranchLogic } from "../interfaces/IBranchLogic.ts";
import type {
  IBranchNamingLogic,
  ImplementationBaseBranchDecisionDto,
} from "../interfaces/IBranchNamingLogic.ts";
import type { IKanbanLogic } from "../interfaces/IKanbanLogic.ts";
import { isGroupParentIssue } from "./GroupParentClassification.ts";

@injectable()
export class BranchNamingLogic implements IBranchNamingLogic {
  constructor(
    @inject(DI_TYPES.BranchLogic) private readonly branchLogic: IBranchLogic,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
  ) {}
  buildProjectBaseBranch(
    parentIssueNumber: IssueNumber,
    pattern: BranchPatternVo | string = DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
  ): BranchName {
    const raw =
      typeof pattern === "string" ? pattern : (pattern?.getValue() ?? "");
    return this.branchLogic.expandPattern(
      this.branchLogic.normalizePattern(
        raw,
        DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
      ),
      parentIssueNumber,
    );
  }
  buildIssueWorkingBranch({
    issueNumber,
    hasParentProject,
    branches,
  }: Parameters<IBranchNamingLogic["buildIssueWorkingBranch"]>[0]): BranchName {
    const rawIssue =
        typeof branches?.issue === "string"
          ? branches.issue
          : branches?.issue?.getValue(),
      rawChild =
        typeof branches?.childIssue === "string"
          ? branches.childIssue
          : branches?.childIssue?.getValue(),
      issuePat = this.branchLogic.normalizePattern(
        rawIssue,
        DEFAULT_ISSUE_BRANCH_PATTERN,
      );
    return this.branchLogic.expandPattern(
      hasParentProject
        ? this.branchLogic.normalizePattern(rawChild, issuePat)
        : issuePat,
      issueNumber,
    );
  }
  resolveImplementationBaseBranch({
    defaultBranch,
    parentIssueNumber,
    parentLabels = [],
    parentEvents = [],
    parentBody,
    projectBranchExists = false,
    projectBranchPattern = DEFAULT_PROJECT_BASE_BRANCH_PATTERN,
    parentInDifferentRepository = false,
  }: Parameters<
    IBranchNamingLogic["resolveImplementationBaseBranch"]
  >[0]): ImplementationBaseBranchDecisionDto {
    if (parentInDifferentRepository)
      return {
        baseBranch: defaultBranch,
        isProjectBranch: false,
        reason:
          "Parent is in a different repository, so no integration branch is used.",
      };
    const st = this.kanbanLogic.resolveLatestStatus(parentLabels, parentEvents);
    if (
      !parentIssueNumber?.isValid() ||
      !st ||
      st.equals(KanbanStatus.Done) ||
      st.equals(KanbanStatus.Release) ||
      !isGroupParentIssue(
        this.kanbanLogic,
        parentLabels,
        parentEvents,
        parentBody,
      )
    )
      return {
        baseBranch: defaultBranch,
        isProjectBranch: false,
        reason: "No active parent Project.",
      };
    const projBranch = this.buildProjectBaseBranch(
      parentIssueNumber,
      projectBranchPattern,
    );
    return projectBranchExists
      ? {
          baseBranch: projBranch,
          isProjectBranch: true,
          reason: `Parent #${parentIssueNumber.getValue()} is a Project with integration branch "${projBranch.getValue()}".`,
        }
      : {
          baseBranch: defaultBranch,
          isProjectBranch: false,
          reason: `Parent #${parentIssueNumber.getValue()} is a Project, but integration branch "${projBranch.getValue()}" is missing.`,
        };
  }
}
