import { inject, injectable, optional } from "inversify";
import { FlagVo, IssueNumber } from "../../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { SyncKanbanContextDto } from "../../../handler/interfaces/ISyncKanbanHandler.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";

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
  ) {
    this.env = env;
  }
  async load(): Promise<SyncKanbanContextDto> {
    const repo = this.configSource.repo(),
      config = this.configSource.loadConfig(),
      ev = this.configSource.readEventPayload(),
      num = new IssueNumber(
        Number(
          this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
        ),
      ),
      eventAction =
        this.env.STAGE_EVENT_ACTION || ev?.action?.getValue() || "labeled",
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "";
    const { dto, raw, events } = await this.issueResolver.resolveTriggerIssue(
      repo,
      num,
      ev,
      triggerLabel,
    );
    // Only an explicit `false` (`parent_issue_url: null`) means "no parent"; `undefined` must still be explored.
    const mayHaveParent = raw.hasParent?.getValue() !== false;
    // 親の存在が確定している場合のみ階層を取得する（不明時は遅延ロードに任せ API を叩かない）
    let diffRepo = false;
    const hasConfirmedParent = Boolean(raw.hasParent?.getValue());
    if (hasConfirmedParent) {
      try {
        const h = await this.parentLoader.fetchHierarchy(repo, num);
        diffRepo = h.parent ? !h.parent.repository.equals(repo) : false;
      } catch {
        diffRepo = false;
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
    };
  }
}
