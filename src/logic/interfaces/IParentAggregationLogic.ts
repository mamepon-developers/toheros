import type {
  ClientIssueEventDto,
  ParentStatusAggregationDto,
  ProjectIntegrationActionDto,
} from "../../../core/entities/dto/index.ts";
import type {
  BodyVo,
  ItemStateVo,
  KanbanStatus,
  LabelName,
  PullRequestNumber,
} from "../../../core/entities/vo/index.ts";
import type {
  ParentProjectCompletionDecisionDto,
  SubIssueSummaryInputDto,
} from "./ISyncLogic.ts";

export type { ParentProjectCompletionDecisionDto, SubIssueSummaryInputDto };

export interface IParentAggregationLogic {
  isProjectIssue(input: {
    readonly currentLabels: readonly LabelName[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly issueBody?: BodyVo | null;
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
  }): boolean;
  resolveTerminalStatus(input: {
    readonly currentLabels: readonly LabelName[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly issueBody?: BodyVo | null;
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
    readonly childrenOnlyInOtherRepositories?: boolean;
  }): KanbanStatus;
  aggregateParentStatus(input: {
    readonly parentLabels: readonly LabelName[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | null;
    readonly subIssues: readonly SubIssueSummaryInputDto[];
    readonly childrenOnlyInOtherRepositories?: boolean;
  }): ParentStatusAggregationDto;
  evaluateParentProjectCompletion(input: {
    readonly parentState: ItemStateVo;
    readonly parentLabels: readonly LabelName[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | null;
    readonly subIssues: readonly SubIssueSummaryInputDto[];
    readonly childrenOnlyInOtherRepositories?: boolean;
  }): ParentProjectCompletionDecisionDto;
  evaluateProjectIntegrationAction(input: {
    readonly projectBranchExists: boolean;
    readonly existingIntegrationPrNumber?: PullRequestNumber | null;
    readonly completeWithoutIntegrationBranch?: boolean;
  }): ProjectIntegrationActionDto;
}
