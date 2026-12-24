import type {
  BranchPatternsDto,
  ClientIssueEventDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BodyVo,
  BranchName,
  BranchPatternVo,
  IssueNumber,
  LabelName,
} from "../../../core/entities/vo/index.ts";

export type ImplementationBaseBranchDecisionDto = {
  readonly baseBranch: BranchName;
  readonly isProjectBranch: boolean;
  readonly reason: string;
};

export interface IBranchNamingLogic {
  buildProjectBaseBranch(
    parentIssueNumber: IssueNumber,
    pattern?: BranchPatternVo | string,
  ): BranchName;
  buildIssueWorkingBranch(input: {
    readonly issueNumber: IssueNumber;
    readonly hasParentProject: boolean;
    readonly branches?:
      | Partial<BranchPatternsDto>
      | Partial<
          Record<
            "projectBase" | "issue" | "childIssue",
            BranchPatternVo | string
          >
        >;
  }): BranchName;
  resolveImplementationBaseBranch(input: {
    readonly defaultBranch: BranchName;
    readonly parentIssueNumber?: IssueNumber | null;
    readonly parentLabels?: readonly (LabelName | string)[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | string | null;
    readonly projectBranchExists?: boolean;
    readonly projectBranchPattern?: BranchPatternVo | string;
    readonly parentInDifferentRepository?: boolean;
  }): ImplementationBaseBranchDecisionDto;
}
