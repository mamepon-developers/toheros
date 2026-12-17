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
  TrackerScopeVo,
} from "../../../core/entities/vo/index.ts";

export interface IClientIssueApi {
  getIssue(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueDto>;
  getHierarchy(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueHierarchyDto>;
  listEvents(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueEventDto[]>;
  listComments(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
  ): Promise<ClientIssueCommentDto[]>;
  listByLabels(
    scope: TrackerScopeVo,
    options?: ClientListIssuesOptionsDto,
  ): Promise<ClientIssueDto[]>;
  createComment(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void>;
  updateBody(
    scope: TrackerScopeVo,
    issueNumber: IssueNumber,
    body: string,
  ): Promise<void>;
  close(scope: TrackerScopeVo, issueNumber: IssueNumber): Promise<void>;
  create(
    scope: TrackerScopeVo,
    input: ClientCreateIssueInputDto,
  ): Promise<ClientCreatedIssueDto>;
  linkSubIssue(
    scope: TrackerScopeVo,
    input: ClientLinkSubIssueInputDto,
  ): Promise<void>;
  /** ユーザーのリポジトリ権限。404・取得失敗は none にフェイルクローズする。 */
  getCollaboratorPermission(
    scope: TrackerScopeVo,
    login: string,
  ): Promise<CollaboratorPermissionVo>;
}
