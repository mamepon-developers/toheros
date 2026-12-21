import { inject, injectable } from "inversify";
import type { CrossRepoParentTargetDto } from "../../../../core/entities/dto/index.ts";
import { FlagVo, IssueNumber } from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { SyncKanbanContextDto } from "../../../handler/interfaces/ISyncKanbanHandler.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import { parseSyncParentMarkerTarget } from "../shared/SyncHierarchyHelper.ts";
import {
  fetchStaleWaitMergedIssues,
  hasMergedLinkedPullRequest,
} from "./StaleWaitMergedLoader.ts";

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
      const rawNum =
          ev?.dispatchParentIssueNumber?.getValue() ??
          Number(this.env.STAGE_ISSUE_NUMBER),
        parentIssueNumber = new IssueNumber(rawNum);
      if (!parentIssueNumber.isValid())
        throw new Error("parent_issue_number が不正です。");
      const dispatchRepository = ev?.dispatchParentRepository;
      // GitHub のリポジトリ名は大文字小文字を区別しないため正規化して比較する
      if (
        dispatchRepository &&
        dispatchRepository.getValue().toLowerCase() !==
          repo.getValue().toLowerCase()
      )
        throw new Error(
          "parent_repository は自リポジトリ以外を指定できません。",
        );
      const parentRepository = dispatchRepository ?? repo;
      return {
        issue: this.issueResolver.toIssueDto(parentRepository, {
          number: parentIssueNumber.getValue(),
          labels: [],
        }),
        config,
        eventAction: "workflow_dispatch",
        dispatchAdvanceParentTarget: {
          parentRepository,
          parentIssueNumber,
        },
      };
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
    const parentInDifferentRepository = new FlagVo(diffRepo);
    return {
      issue: { ...dto, parentInDifferentRepository },
      config,
      eventAction,
      triggerLabel,
      issueEvents: events,
      hasParent: hasConfirmedParent,
      subIssueCount: raw.subIssueCount?.getValue() ?? 0,
      ...(this.prApi?.get
        ? {
            checkLinkedPullRequestMerged: (target) =>
              hasMergedLinkedPullRequest(
                repo,
                target.body.getValue(),
                this.prApi,
              ),
          }
        : {}),
      ...(this.issueApi?.listByLabels && this.prApi?.get
        ? {
            loadStaleWaitMergedIssues: () =>
              fetchStaleWaitMergedIssues({
                repo,
                issueApi: this.issueApi,
                prApi: this.prApi,
                issueResolver: this.issueResolver,
                parentLoader: this.parentLoader,
              }),
          }
        : {}),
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
        : undefined,
      loadCrossRepoParentTarget: mayHaveParent
        ? () =>
            cachedCrossTarget !== undefined
              ? Promise.resolve(cachedCrossTarget)
              : (this.parentLoader.resolveCrossRepoParentTarget?.(repo, num) ??
                Promise.resolve(null))
        : undefined,
    };
  }
}
