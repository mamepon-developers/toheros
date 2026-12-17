import type {
  AiLoopConfigDto,
  ClientIssueCommentDto,
  ClientIssueEventDto,
  DecomposeProjectLatestStateDto,
  DecomposeProjectResultDto,
  IssueContextDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { BranchName } from "../../../core/entities/vo/index.ts";

export type DecomposeProjectContextDto = {
  readonly issue: IssueContextDto;
  readonly issueNodeId?: string;
  readonly config: AiLoopConfigDto;
  readonly defaultBranch: BranchName;
  readonly triggerLabel?: string;
  readonly issueEvents?: readonly ClientIssueEventDto[];
  readonly issueComments?: readonly ClientIssueCommentDto[];
  readonly hasParent?: boolean;
  readonly parentInDifferentRepository?: boolean;
  readonly existingSubIssueCount?: number;
  readonly runUrl?: string;
  readonly reloadParentBody?: () => Promise<string>;
  readonly reloadLatestState?: () => Promise<DecomposeProjectLatestStateDto>;
};
export interface IDecomposeProjectHandler {
  handle(
    context: DecomposeProjectContextDto,
  ): Promise<LogicResult<DecomposeProjectResultDto>>;
}
