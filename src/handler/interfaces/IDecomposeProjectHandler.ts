import type {
  ClientIssueCommentDto,
  ClientIssueEventDto,
  DecomposeProjectLatestStateDto,
  DecomposeProjectResultDto,
  IssueContextDto,
  ToherosConfigDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type { BranchName } from "../../../core/entities/vo/index.ts";

export type DecomposeProjectContextDto = {
  readonly issue: IssueContextDto;
  readonly issueNodeId?: string;
  readonly config: ToherosConfigDto;
  readonly defaultBranch: BranchName;
  readonly triggerLabel?: string;
  readonly triggerActorTrusted?: boolean;
  readonly issueEvents?: readonly ClientIssueEventDto[];
  readonly issueComments?: readonly ClientIssueCommentDto[];
  readonly hasParent?: boolean;
  readonly existingSubIssueCount?: number;
  readonly existingSubIssues?: readonly IssueContextDto[];
  readonly runUrl?: string;
  /** 起票先として許可する子 Repository の slug（`owner/repo`）。未指定時は自リポジトリのみ */
  readonly childRepositories?: readonly string[];
  readonly reloadParentBody: (() => Promise<string>) | null;
  readonly reloadLatestState:
    | (() => Promise<DecomposeProjectLatestStateDto>)
    | null;
};
export interface IDecomposeProjectHandler {
  handle(
    context: DecomposeProjectContextDto,
  ): Promise<LogicResult<DecomposeProjectResultDto>>;
  /** 親 Issue 本文のまとまりごとに、Backlog の子 Issue を作成してリンクする。 */
  splitParent(
    context: DecomposeProjectContextDto,
  ): Promise<LogicResult<DecomposeProjectResultDto>>;
}
