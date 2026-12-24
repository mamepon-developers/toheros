import type {
  AdvanceParentProjectContextDto,
  ClientEventPayloadDto,
  CrossRepoParentTargetDto,
  IssueContextDto,
  ToherosConfigDto,
} from "../../../../core/entities/dto/index.ts";
import type {
  BranchName,
  IssueNumber,
  RepositorySlug,
} from "../../../../core/entities/vo/index.ts";

/** 親子階層（親・子 Issue・兄弟 Issue）。 */
export interface ParentHierarchy {
  readonly parent: IssueContextDto | null;
  readonly subIssues: IssueContextDto[];
  readonly parentSubIssues: IssueContextDto[];
}

/** 親 Project 進行（advance-parent）の入力コンテキストを構築するローダー。 */
export interface IParentProjectContextLoader {
  fetchHierarchy(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ParentHierarchy>;
  buildParentAdvanceContext(
    repo: RepositorySlug,
    config: ToherosConfigDto,
    childNum: IssueNumber,
    defaultBranch?: BranchName,
    ev?: ClientEventPayloadDto | null,
  ): Promise<AdvanceParentProjectContextDto | null>;
  /** 親 Issue が別リポジトリにある場合のみ連携起動用の親ターゲットを返す（同一リポジトリ・親なしは null）。 */
  resolveCrossRepoParentTarget(
    repo: RepositorySlug,
    childNum: IssueNumber,
  ): Promise<CrossRepoParentTargetDto | null>;
  buildAdvanceContext(
    repo: RepositorySlug,
    config: ToherosConfigDto,
    parent: IssueContextDto,
    subIssues: IssueContextDto[],
    defaultBranch?: BranchName,
    ev?: ClientEventPayloadDto | null,
  ): Promise<AdvanceParentProjectContextDto>;
  /** `STAGE_PARENT_ISSUE_NUMBER`（および任意の親 Repo スラッグ）から統合進行コンテキストを組み立てる（Read-Only）。 */
  loadAdvanceParentContext(
    parentRepository?: RepositorySlug,
  ): Promise<AdvanceParentProjectContextDto>;
}
