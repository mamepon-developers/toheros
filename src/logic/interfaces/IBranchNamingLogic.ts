import type { ClientIssueEventDto } from "../../../core/entities/dto/index.ts";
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
    pattern?: BranchPatternVo | null,
  ): BranchName;
  buildIssueWorkingBranch(input: {
    readonly issueNumber: IssueNumber;
    readonly hasParentProject: boolean;
    readonly branches?: {
      readonly projectBase?: BranchPatternVo | null;
      readonly issue?: BranchPatternVo | null;
      readonly childIssue?: BranchPatternVo | null;
    };
  }): BranchName;
  resolveImplementationBaseBranch(input: {
    readonly defaultBranch: BranchName;
    readonly parentIssueNumber?: IssueNumber | null;
    readonly parentLabels?: readonly LabelName[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | null;
    readonly projectBranchExists?: boolean;
    readonly projectBranchPattern?: BranchPatternVo | null;
    readonly parentInDifferentRepository?: boolean;
  }): ImplementationBaseBranchDecisionDto;
}
