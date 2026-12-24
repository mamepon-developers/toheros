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
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly issueBody?: BodyVo | string | null;
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
  }): boolean;
  resolveTerminalStatus(input: {
    readonly currentLabels: readonly (LabelName | string)[];
    readonly issueEvents?: readonly ClientIssueEventDto[];
    readonly issueBody?: BodyVo | string | null;
    readonly hasParent?: boolean;
    readonly subIssueCount?: number;
    readonly parentInDifferentRepository?: boolean;
  }): KanbanStatus;
  aggregateParentStatus(input: {
    readonly parentLabels: readonly (LabelName | string)[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | string | null;
    readonly subIssues: readonly SubIssueSummaryInputDto[];
  }): ParentStatusAggregationDto;
  evaluateParentProjectCompletion(input: {
    readonly parentState: ItemStateVo | string;
    readonly parentLabels: readonly (LabelName | string)[];
    readonly parentEvents?: readonly ClientIssueEventDto[];
    readonly parentBody?: BodyVo | string | null;
    readonly subIssues: readonly SubIssueSummaryInputDto[];
  }): ParentProjectCompletionDecisionDto;
  evaluateProjectIntegrationAction(input: {
    readonly projectBranchExists: boolean;
    readonly existingIntegrationPrNumber?: PullRequestNumber | null;
    readonly completeWithoutIntegrationBranch?: boolean;
  }): ProjectIntegrationActionDto;
}
