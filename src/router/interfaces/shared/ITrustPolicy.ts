import type {
  ClientEventPayloadDto,
  ClientIssueCommentDto,
} from "../../../../core/entities/dto/index.ts";
import type {
  ClientActorVo,
  CollaboratorPermissionVo,
  IssueNumber,
  RepositorySlug,
} from "../../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";

/** 権限照会に必要な最小 API。 */
export type TrustPermissionApi = Pick<
  IClientPullRequestApi,
  "getCollaboratorPermission"
>;

/** 信頼判定（認可 Bot / write+ 権限）を集約するポリシー。 */
export interface ITrustPolicy {
  /** `(repository, login)` 単位でメモ化した権限照会。失敗は none でフェイルクローズ。 */
  lookupPermission(
    repo: RepositorySlug,
    login: string,
    api?: TrustPermissionApi,
  ): Promise<CollaboratorPermissionVo>;
  /** 認可 Bot、または write+ 権限のユーザーのみ true。 */
  isTrustedActor(
    repo: RepositorySlug,
    user: ClientActorVo | null | undefined,
    api?: TrustPermissionApi,
  ): Promise<boolean>;
  /** 信頼できる投稿者の要素のみを返す。 */
  filterTrusted<T extends { readonly user?: ClientActorVo | null }>(
    repo: RepositorySlug,
    items: readonly T[],
    api?: TrustPermissionApi,
  ): Promise<T[]>;
  /** 信頼できる投稿者（認可 Bot / write+ 権限）の Issue コメントのみを返す。 */
  listTrustedIssueComments(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ClientIssueCommentDto[]>;
  /** `pull_request_review` イベントの投稿者が信頼できなければ例外で中断する。 */
  assertTrustedReviewTrigger(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    api?: TrustPermissionApi,
  ): Promise<void>;
  /** `labeled` トリガーの検査。許可は null、拒否は理由を返す。 */
  rejectUntrustedLabelTrigger(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    api?: TrustPermissionApi,
  ): Promise<string | null>;
}
