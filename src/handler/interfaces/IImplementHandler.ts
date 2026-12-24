import type {
  ClientIssueCommentDto,
  ClientIssueEventDto,
  ImplementPrepareDto,
  ImplementResultDto,
  ImplementReviewResumeDto,
  ImplementStageContextDto,
  ImplementThinkOutputDto,
  IssueContextDto,
  ToherosConfigDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  GitAuthorVo,
  IssueNumber,
  LabelName,
  TextVo,
} from "../../../core/entities/vo/index.ts";
/** apply が書き込み直前に Issue の最新状態を再読込するための関数を保持する実行時コンテキスト。 */
export type ImplementReloadableContext = {
  readonly reloadLatestIssue: (() => Promise<IssueContextDto>) | null;
};
export type ImplementContextDto = {
  readonly issue: IssueContextDto;
  readonly config: ToherosConfigDto;
  readonly defaultBranch: BranchName;
  readonly parentIssueNumber?: IssueNumber | null;
  readonly parentLabels?: readonly (LabelName | string)[];
  readonly parentEvents?: readonly ClientIssueEventDto[];
  readonly projectBranchExists?: boolean;
  readonly issueComments?: readonly ClientIssueCommentDto[];
  readonly commitAuthor?: GitAuthorVo;
  readonly runUrl?: string;
  readonly cwd?: string;
  readonly repoRoot?: string;
  readonly artifactDir?: string;
  readonly reloadLatestIssue: (() => Promise<IssueContextDto>) | null;
  readonly reloadIssueBody: (() => Promise<string>) | null;
  readonly detectReviewResume:
    | ((workingBranch: BranchName) => Promise<ImplementReviewResumeDto | null>)
    | null;
  readonly detectOpenPullRequest:
    | ((
        workingBranch: BranchName,
      ) => Promise<ImplementReviewResumeDto["pullRequestNumber"] | null>)
    | null;
};
export interface IImplementThinkHandler {
  think(
    context: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementThinkOutputDto>>;
}
export interface IImplementApplyHandler {
  apply(
    context: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    thought: ImplementThinkOutputDto,
  ): Promise<LogicResult<ImplementResultDto>>;
  /** prepare が escalate_wait を返した場合に、最新状態を再確認したうえで Wait 遷移を行う。 */
  escalateWait(
    context: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
  ): Promise<LogicResult<ImplementResultDto>>;
  failThink(
    context: ImplementContextDto | ImplementStageContextDto,
    prepared: ImplementPrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<ImplementResultDto>>;
}
export interface IImplementHandler
  extends IImplementThinkHandler,
    IImplementApplyHandler {
  prepare(
    context: ImplementContextDto,
  ): Promise<LogicResult<ImplementPrepareDto>>;
}
