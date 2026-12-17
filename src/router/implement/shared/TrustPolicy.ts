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
  TrackerScopeVo,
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
    api: TrustPermissionApi = {
      getCollaboratorPermission: (r, l) =>
        this.issueApi.getCollaboratorPermission(
          TrackerScopeVo.fromRepository(r),
          l,
        ),
    },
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
      await this.issueApi.listComments(
        TrackerScopeVo.fromRepository(repo),
        num,
      ),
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
    if (ev?.workflowRun) {
      const wr = ev.workflowRun;
      if (
        wr.isFork.getValue() ||
        !wr.headRepositoryFullName ||
        wr.headRepositoryFullName.getValue().toLowerCase() !==
          repo.getValue().toLowerCase()
      ) {
        throw new Error(
          'Ignored review by untrusted author "fork" (workflow_run from fork or mismatched repository).',
        );
      }
      const actors = [wr.actor, ev.sender].filter((a): a is ClientActorVo =>
        Boolean(a && (a.login?.getValue() ?? "").trim().length > 0),
      );
      if (actors.length === 0) {
        throw new Error(
          'Ignored review by untrusted author "unknown" (workflow_run actor is unknown).',
        );
      }
      for (const actor of actors) {
        if (await this.isTrustedActor(repo, actor, api)) continue;
        const login = actor.login?.getValue() ?? "unknown";
        throw new Error(
          `Ignored review by untrusted author "${login}" (permission is below write).`,
        );
      }
    }
  }
  /**
   * `auto-merge-gate3` ステージの信頼境界検査。許可する場合は null、拒否する場合は理由を返す。
   * - `labeled` イベントで `auto-release:eligible` が付与された場合、または同一リポジトリの `workflow_run.completed` イベントのみ許可
   * - fork PR・自身（Gate 3 Auto Merge）の完了・書き込み権限を持たない実行者は拒否（fail closed）
   */
  async rejectUntrustedLabelTrigger(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    api?: TrustPermissionApi,
  ): Promise<string | null> {
    if (ev?.action?.equals(EventActionVo.Completed) && ev.workflowRun) {
      const wr = ev.workflowRun,
        wfName = (wr.name?.getValue() ?? "").trim();
      if (wfName === "Gate 3 Auto Merge")
        return "Ignored: workflow_run from Gate 3 Auto Merge itself.";
      if (
        wr.isFork.getValue() ||
        !wr.headRepositoryFullName ||
        wr.headRepositoryFullName.getValue().toLowerCase() !==
          repo.getValue().toLowerCase()
      ) {
        return "Ignored workflow_run from fork or mismatched repository.";
      }
      const actors = [wr.actor, ev.sender].filter((a): a is ClientActorVo =>
        Boolean(a && (a.login?.getValue() ?? "").trim().length > 0),
      );
      if (actors.length === 0) return "Ignored: workflow_run actor is unknown.";
      for (const actor of actors) {
        const login = (actor.login?.getValue() ?? "").trim();
        if (this.kanbanLogic.isBotLogin(login, actor.type?.getValue()))
          continue;
        const permission = await this.lookupPermission(repo, login, api);
        if (!permission.isTrusted(TRUSTED_COLLABORATOR_PERMISSIONS)) {
          return `Ignored workflow_run by untrusted user "${login}" (permission=${permission.getValue()}).`;
        }
      }
      return null;
    }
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
