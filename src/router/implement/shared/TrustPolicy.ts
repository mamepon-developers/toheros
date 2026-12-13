import { inject, injectable } from "inversify";
import {
  LABEL_AUTO_RELEASE_ELIGIBLE,
  TRUSTED_COLLABORATOR_PERMISSIONS,
} from "../../../../core/entities/constants/index.ts";
import type {
  ClientEventPayloadDto,
  ClientIssueCommentDto,
} from "../../../../core/entities/dto/index.ts";
import {
  type ClientActorVo,
  CollaboratorPermissionVo,
  EventActionVo,
  type IssueNumber,
  type RepositorySlug,
} from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { IKanbanLogic } from "../../../logic/interfaces/IKanbanLogic.ts";
import type {
  ITrustPolicy,
  TrustPermissionApi,
} from "../../interfaces/shared/ITrustPolicy.ts";

@injectable()
export class TrustPolicy implements ITrustPolicy {
  /** `(repository, login)` 単位の権限照会メモ。インスタンス（= ステージ実行）ごとに保持し、永続共有しない。 */
  private readonly permissionCache = new Map<
    string,
    Promise<CollaboratorPermissionVo>
  >();
  constructor(
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
  ) {}
  /** Permission API で write 以上か判定する（同一 login は 1 回のみ照会。失敗は none でフェイルクローズ）。 */
  lookupPermission(
    repo: RepositorySlug,
    login: string,
    api: TrustPermissionApi = this.issueApi,
  ): Promise<CollaboratorPermissionVo> {
    const key = `${repo.getValue().toLowerCase()}\u0000${login.toLowerCase()}`;
    let p = this.permissionCache.get(key);
    if (!p) {
      p = Promise.resolve()
        .then(() => api.getCollaboratorPermission(repo, login))
        .catch(() => CollaboratorPermissionVo.None);
      this.permissionCache.set(key, p);
    }
    return p;
  }
  /** 認可 Bot、または Permission が write+（admin / maintain / write）のユーザーのみ信頼する。 */
  async isTrustedActor(
    repo: RepositorySlug,
    user: ClientActorVo | null | undefined,
    api?: TrustPermissionApi,
  ): Promise<boolean> {
    if (this.kanbanLogic.isBotLogin(user?.login, user?.type)) return true;
    const login = (user?.login?.getValue() ?? "").trim();
    if (!login) return false;
    return (await this.lookupPermission(repo, login, api)).isTrusted(
      TRUSTED_COLLABORATOR_PERMISSIONS,
    );
  }
  async filterTrusted<T extends { readonly user?: ClientActorVo | null }>(
    repo: RepositorySlug,
    items: readonly T[],
    api?: TrustPermissionApi,
  ): Promise<T[]> {
    const flags = await Promise.all(
      items.map((it) => this.isTrustedActor(repo, it.user, api)),
    );
    return items.filter((_, i) => flags[i]);
  }
  /** 認可 Bot または write+ 権限ユーザーの Issue コメントのみを返す。 */
  async listTrustedIssueComments(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ClientIssueCommentDto[]> {
    // 外部ユーザーのコメントは AI プロンプトへ渡さない（プロンプトインジェクション対策）。
    return this.filterTrusted(
      repo,
      await this.issueApi.listComments(repo, num),
    );
  }
  /**
   * `pull_request_review` イベントで起動された場合、レビュー投稿者が認可 Bot / write+ でなければ
   * 例外で処理を中断する（フェイルクローズ）。レビュー以外のイベントでは何もしない。
   */
  async assertTrustedReviewTrigger(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    api?: TrustPermissionApi,
  ): Promise<void> {
    const review = ev?.review;
    if (review) {
      if (await this.isTrustedActor(repo, review.user, api)) return;
      const login = review.user?.login?.getValue() ?? "unknown";
      throw new Error(
        `Ignored review by untrusted author "${login}" (permission is below write).`,
      );
    }
    if (ev?.action?.equals(EventActionVo.Closed) && ev.sender) {
      if (await this.isTrustedActor(repo, ev.sender, api)) return;
      const login = ev.sender.login?.getValue() ?? "unknown";
      throw new Error(
        `Ignored review by untrusted author "${login}" (permission is below write).`,
      );
    }
  }
  /**
   * `auto-merge-gate3` ステージの信頼境界検査。許可する場合は null、拒否する場合は理由を返す。
   * - `labeled` イベントで `auto-release:eligible` が付与された場合のみ許可（それ以外・イベント情報なしは拒否）
   * - ラベル付与者が Bot、またはリポジトリ書き込み権限を持つ場合のみ許可
   * 判定できない場合は常に拒否する（fail closed）。
   */
  async rejectUntrustedLabelTrigger(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    api?: TrustPermissionApi,
  ): Promise<string | null> {
    if (!ev?.action?.equals(EventActionVo.Labeled) || !ev.label)
      return "Ignored: not a `labeled` event.";
    const labelName = ev.label.getValue();
    if (labelName !== LABEL_AUTO_RELEASE_ELIGIBLE)
      return `Ignored label "${labelName || "unknown"}" (only \`${LABEL_AUTO_RELEASE_ELIGIBLE}\` triggers Gate 3).`;
    const login = (ev.sender?.login?.getValue() ?? "").trim();
    if (!login) return "Ignored: label sender is unknown.";
    if (this.kanbanLogic.isBotLogin(login, ev.sender?.type?.getValue()))
      return null;
    const permission = await this.lookupPermission(repo, login, api);
    return permission.isTrusted(TRUSTED_COLLABORATOR_PERMISSIONS)
      ? null
      : `Ignored label by untrusted user "${login}" (permission=${permission.getValue()}).`;
  }
}
