import type {
  AdvanceParentProjectContextDto,
  AiLoopConfigDto,
  ClientEventPayloadDto,
  IssueContextDto,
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
    config: AiLoopConfigDto,
    childNum: IssueNumber,
    defaultBranch?: BranchName,
    ev?: ClientEventPayloadDto | null,
  ): Promise<AdvanceParentProjectContextDto | null>;
  buildAdvanceContext(
    repo: RepositorySlug,
    config: AiLoopConfigDto,
    parent: IssueContextDto,
    subIssues: IssueContextDto[],
    defaultBranch?: BranchName,
    ev?: ClientEventPayloadDto | null,
  ): Promise<AdvanceParentProjectContextDto>;
  /** `STAGE_PARENT_ISSUE_NUMBER` の親 Issue から統合進行コンテキストを組み立てる（Read-Only）。 */
  loadAdvanceParentContext(): Promise<AdvanceParentProjectContextDto>;
}
