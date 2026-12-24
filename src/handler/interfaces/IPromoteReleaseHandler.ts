import type {
  AdvanceParentProjectContextDto,
  ClientItemStateDto,
  CrossRepoParentTargetDto,
  IssueContextDto,
  MergeEligibleOptionsDto,
  PatchArtifactDto,
  PromoteReleaseLatestStateDto,
  PromoteReleasePrepareDto,
  PromoteReleaseResultDto,
  PromoteReleaseStageContextDto,
  PullRequestContextDto,
  ThinkResultDto,
  ToherosConfigDto,
} from "../../../core/entities/dto/index.ts";
import type { LogicResult } from "../../../core/entities/errors/index.ts";
import type {
  BranchName,
  GitAuthorVo,
  HeadCiStateVo,
  TextVo,
} from "../../../core/entities/vo/index.ts";
export type PromoteReleaseContextDto = {
  readonly pullRequest: PullRequestContextDto;
  readonly prState: ClientItemStateDto;
  readonly linkedIssue: IssueContextDto | null;
  readonly config: ToherosConfigDto;
  readonly defaultBranch: BranchName;
  readonly mergeable?: boolean | null;
  readonly mergeableState?: string | null;
  readonly prMerged?: boolean | null;
  readonly headCiState?: HeadCiStateVo | null;
  readonly hasAnthropicAuth?: boolean;
  readonly commitAuthor?: GitAuthorVo;
  readonly parentAdvanceContext?: AdvanceParentProjectContextDto | null;
  readonly loadParentAdvanceContext:
    | (() => Promise<AdvanceParentProjectContextDto | null>)
    | null;
  readonly loadCrossRepoParentTarget:
    | (() => Promise<CrossRepoParentTargetDto | null>)
    | null;
  readonly readWorkspaceFile: ((filePath: string) => string) | null;
  readonly runUrl?: string;
  readonly cwd?: string;
  readonly artifactDir?: string;
  readonly thinkResult?: ThinkResultDto | null;
};
/** apply が書き込み直前に最新状態（PR・承認 commitId・紐付き Issue）を再読込するための関数を保持する実行時コンテキスト。 */
export type PromoteReleaseReloadableContext = {
  readonly reloadLatestState:
    | (() => Promise<PromoteReleaseLatestStateDto>)
    | null;
};
export interface IPromoteReleaseHandler {
  /** 昇格判定・rebase 試行と競合判定（外部書き込みは一切しない）。競合時は作業ツリーを競合状態のまま残す。 */
  prepare(
    context: PromoteReleaseContextDto,
  ): Promise<LogicResult<PromoteReleasePrepareDto>>;
  /** 競合解消のみ（Claude）。push / rebase 完了 / GitHub 書き込みは行わない。競合なしなら null。 */
  think(
    context: PromoteReleaseContextDto | PromoteReleaseStageContextDto,
    prepared: PromoteReleasePrepareDto,
  ): Promise<LogicResult<PatchArtifactDto | null>>;
  /** 検証後に rebase / commit / push / merge。検証 fail 時は merge・push しない。 */
  apply(
    context: PromoteReleaseContextDto | PromoteReleaseStageContextDto,
    prepared: PromoteReleasePrepareDto,
    patch: PatchArtifactDto | null,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
  failThink(
    context: PromoteReleaseContextDto | PromoteReleaseStageContextDto,
    prepared: PromoteReleasePrepareDto,
    reason: TextVo | string,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
  /** 昇格可否の判定を済ませた PR を、競合処理を含めてマージし Release へ進める。 */
  mergeEligible(
    context: PromoteReleaseContextDto,
    options?: MergeEligibleOptionsDto,
  ): Promise<LogicResult<PromoteReleaseResultDto>>;
}
