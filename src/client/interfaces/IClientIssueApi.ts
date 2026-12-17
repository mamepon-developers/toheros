import type {
  ClientCreatedIssueDto,
  ClientCreateIssueInputDto,
  ClientIssueCommentDto,
  ClientIssueDto,
  ClientIssueEventDto,
  ClientIssueHierarchyDto,
  ClientLinkSubIssueInputDto,
  ClientListIssuesOptionsDto,
} from "../../../core/entities/dto/index.ts";
import type {
  CollaboratorPermissionVo,
  IssueNumber,
  RepositorySlug,
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";

/** 移行期間のスコープ指定。既存呼び出し元は `RepositorySlug` のまま渡せる。 */
export type IssueApiScope = TrackerScopeVo | RepositorySlug;

export interface IClientIssueApi {
  getIssue(
    scope: IssueApiScope,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueDto>;
  getHierarchy(
    scope: IssueApiScope,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueHierarchyDto>;
  listEvents(
    scope: IssueApiScope,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueEventDto[]>;
  listComments(
    scope: IssueApiScope,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueCommentDto[]>;
  listByLabels(
    scope: IssueApiScope,
    options?: ClientListIssuesOptionsDto,
  ): Promise<ClientIssueDto[]>;
  createComment(
    scope: IssueApiScope,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void>;
  updateBody(
    scope: IssueApiScope,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void>;
  close(scope: IssueApiScope, issueNumber: IssueNumber): Promise<void>;
  create(
    scope: IssueApiScope,
    input: ClientCreateIssueInputDto,
  ): Promise<ClientCreatedIssueDto>;
  linkSubIssue(
    scope: IssueApiScope,
    input: ClientLinkSubIssueInputDto,
  ): Promise<void>;
  /** ユーザーのリポジトリ権限。404・取得失敗は none にフェイルクローズする。 */
  getCollaboratorPermission(
    scope: IssueApiScope,
    login: string,
  ): Promise<CollaboratorPermissionVo>;
}
