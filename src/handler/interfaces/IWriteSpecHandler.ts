import type {
  ClientIssueCommentDto,
  ClientIssueEventDto,
  IssueContextDto,
  ToherosConfigDto,
  WriteSpecLatestStateDto,
  WriteSpecResultDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";

export type WriteSpecContextDto = {
  readonly issue: IssueContextDto;
  readonly config: ToherosConfigDto;
  readonly eventAction: string;
  readonly issueEvents?: readonly ClientIssueEventDto[];
  readonly issueComments?: readonly ClientIssueCommentDto[];
  readonly hasParent?: boolean;
  readonly subIssueCount?: number;
  readonly reloadLatestState: (() => Promise<WriteSpecLatestStateDto>) | null;
};
export interface IWriteSpecHandler {
  handle(
    context: WriteSpecContextDto,
  ): Promise<LogicResult<WriteSpecResultDto>>;
}
