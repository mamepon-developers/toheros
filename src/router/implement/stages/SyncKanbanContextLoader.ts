import { inject, injectable } from "inversify";
import type { CrossRepoParentTargetDto } from "../../../../core/entities/dto/index.ts";
import { FlagVo, IssueNumber } from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { SyncKanbanContextDto } from "../../../handler/interfaces/ISyncKanbanHandler.ts";
import type { IBranchLogic } from "../../../logic/interfaces/IBranchLogic.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IPrBundleLoader } from "../../interfaces/shared/IPrBundleLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import { parseSyncParentMarkerTarget } from "../shared/SyncHierarchyHelper.ts";
import {
  fetchStaleWaitMergedIssues,
  hasMergedLinkedPullRequest,
} from "./StaleWaitMergedLoader.ts";
import {
  buildSyncKanbanDispatchContext,
  loadSyncKanbanPullRequestContext,
} from "./SyncKanbanPrEventLoader.ts";

/** sync-kanban ステージのコンテキストを組み立てる（Read-Only）。 */
@injectable()
export class SyncKanbanContextLoader
  implements IStageContextLoader<SyncKanbanContextDto>
{
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.ParentProjectContextLoader)
    private readonly parentLoader: IParentProjectContextLoader,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi?: IClientIssueApi,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi?: IClientPullRequestApi,
    @inject(DI_TYPES.PrBundleLoader)
    private readonly prBundleLoader?: IPrBundleLoader,
    @inject(DI_TYPES.BranchLogic)
    private readonly branchLogic?: IBranchLogic,
  ) {
    this.env = env;
  }
  async load(): Promise<SyncKanbanContextDto> {
    const repo = this.configSource.repo(),
      config = this.configSource.loadConfig(),
      ev = this.configSource.readEventPayload(),
      eventAction =
        this.env.STAGE_EVENT_ACTION || ev?.action?.getValue() || "labeled",
      isDispatch =
        (this.env.STAGE_EVENT_NAME ?? "").trim() === "workflow_dispatch" ||
        eventAction.trim().toLowerCase() === "workflow_dispatch";
    if (isDispatch) {
      return buildSyncKanbanDispatchContext({
        repo,
        config,
        ev,
        envIssueNumber: this.env.STAGE_ISSUE_NUMBER,
        issueResolver: this.issueResolver,
      });
    }
    if (
      this.prBundleLoader &&
      !this.env.STAGE_ISSUE_NUMBER &&
      !ev?.issue &&
      (Boolean(ev?.pullRequest) || Boolean(this.env.STAGE_PR_NUMBER))
    ) {
      return loadSyncKanbanPullRequestContext({
        repo,
        config,
        ev,
        eventAction,
        configSource: this.configSource,
        issueResolver: this.issueResolver,
        parentLoader: this.parentLoader,
        prBundleLoader: this.prBundleLoader,
        branchLogic: this.branchLogic,
      });
    }
    const num = new IssueNumber(
        Number(
          this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
        ),
      ),
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "";
    const { dto, raw, events } = await this.issueResolver.resolveTriggerIssue(
      repo,
      num,
      ev,
      triggerLabel,
    );
    const markerCross = parseSyncParentMarkerTarget(
      dto.body?.getValue() ?? "",
      repo,
    );
    // Only an explicit `false` (`parent_issue_url: null`) without sync marker means "no parent"; `undefined` must still be explored.
    const mayHaveParent =
      raw.hasParent?.getValue() !== false || markerCross !== null;
    // 親の存在が確定している場合のみ階層を取得する（不明時は遅延ロードに任せ API を叩かない）
    let diffRepo = markerCross !== null,
      cachedCrossTarget: CrossRepoParentTargetDto | null | undefined =
        markerCross ?? undefined;
    const hasNativeParent = Boolean(raw.hasParent?.getValue()),
      hasConfirmedParent = hasNativeParent || markerCross !== null;
    if (hasNativeParent) {
      try {
        const h = await this.parentLoader.fetchHierarchy(repo, num);
        diffRepo = h.parent
          ? !h.parent.repository.equals(repo)
          : markerCross !== null;
        cachedCrossTarget =
          h.parent && diffRepo
            ? {
                parentRepository: h.parent.repository,
                parentIssueNumber: h.parent.issueNumber,
              }
            : (markerCross ?? null);
      } catch {
        diffRepo = markerCross !== null;
      }
    }
    const parentInDifferentRepository = new FlagVo(diffRepo),
      subIssueCount = raw.subIssueCount?.getValue() ?? 0;
    // Close 時の完了ステータス判定（Done / Release）には、子 Issue の所属リポジトリが要る。
    let childrenOnlyInOtherRepositories: boolean | undefined;
    if (eventAction.trim().toLowerCase() === "closed" && subIssueCount > 0) {
      try {
        const { subIssues } = await this.parentLoader.fetchHierarchy(repo, num);
        if (subIssues.length > 0)
          childrenOnlyInOtherRepositories = subIssues.every(
            (s) => !s.repository.equals(repo),
          );
      } catch {
        // 取得できない場合は本文の同期マーカーによる推定に任せる。
      }
    }
    const prApi = this.prApi,
      issueApi = this.issueApi;
    return {
      issue: { ...dto, parentInDifferentRepository },
      config,
      eventAction,
      triggerLabel,
      issueEvents: events,
      hasParent: hasConfirmedParent,
      subIssueCount,
      ...(childrenOnlyInOtherRepositories !== undefined
        ? { childrenOnlyInOtherRepositories }
        : {}),
      loadDefaultBranch: () => this.configSource.resolveDefaultBranch(repo, ev),
      checkLinkedPullRequestMerged: prApi
        ? (target) =>
            hasMergedLinkedPullRequest(repo, target.body.getValue(), prApi)
        : null,
      loadStaleWaitMergedIssues:
        issueApi && prApi
          ? () =>
              fetchStaleWaitMergedIssues({
                repo,
                issueApi,
                prApi,
                issueResolver: this.issueResolver,
                parentLoader: this.parentLoader,
              })
          : null,
      // Resolved lazily after the Kanban sync so the hierarchy reflects the updated labels.
      loadLatestIssue: async () => {
        const latest = (await this.issueResolver.fetchIssue(repo, num)).dto;
        return hasConfirmedParent
          ? { ...latest, parentInDifferentRepository }
          : latest;
      },
      loadParentAdvanceContext: mayHaveParent
        ? () =>
            this.parentLoader.buildParentAdvanceContext(
              repo,
              config,
              num,
              undefined,
              ev,
            )
        : null,
      loadCrossRepoParentTarget: mayHaveParent
        ? () =>
            cachedCrossTarget !== undefined
              ? Promise.resolve(cachedCrossTarget)
              : this.parentLoader.resolveCrossRepoParentTarget(repo, num)
        : null,
    };
  }
}
