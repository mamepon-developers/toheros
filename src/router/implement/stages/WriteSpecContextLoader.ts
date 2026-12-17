import { inject, injectable, optional } from "inversify";
import type { WriteSpecLatestStateDto } from "../../../../core/entities/dto/index.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
} from "../../../../core/entities/vo/index.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { WriteSpecContextDto } from "../../../handler/interfaces/IWriteSpecHandler.ts";
import type { IKanbanLogic } from "../../../logic/interfaces/IKanbanLogic.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";

/** write-spec ステージのコンテキストを組み立てる。`reloadLatestState` は呼ばれた時のみ API を叩く。 */
@injectable()
export class WriteSpecContextLoader
  implements IStageContextLoader<WriteSpecContextDto>
{
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.ParentProjectContextLoader)
    private readonly parentLoader: IParentProjectContextLoader,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
  ) {
    this.env = env;
  }
  async load(): Promise<WriteSpecContextDto> {
    const repo = this.configSource.repo(),
      config = this.configSource.loadConfig(),
      ev = this.configSource.readEventPayload(),
      num = new IssueNumber(
        Number(
          this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
        ),
      ),
      eventAction = (
        this.env.STAGE_EVENT_ACTION ||
        ev?.action?.getValue() ||
        "labeled"
      )
        .trim()
        .toLowerCase(),
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "";
    const [{ dto, raw, events, fromEvent }, issueComments] = await Promise.all([
      this.issueResolver.resolveTriggerIssue(repo, num, ev, triggerLabel),
      eventAction !== "labeled"
        ? Promise.resolve([])
        : this.issueResolver.fetchTrustedIssueComments(repo, num),
    ]);
    const hasConfirmedParent = Boolean(raw.hasParent?.getValue());
    let h =
      !fromEvent && raw.subIssueCount === undefined
        ? await this.parentLoader.fetchHierarchy(repo, num)
        : null;
    if (!h && hasConfirmedParent) {
      try {
        h = await this.parentLoader.fetchHierarchy(repo, num);
      } catch {
        h = null;
      }
    }
    const initDiffRepo = new FlagVo(
      h?.parent ? !h.parent.repository.equals(repo) : false,
    );
    const reloadLatestState = async (): Promise<WriteSpecLatestStateDto> => {
      const fresh = await this.issueResolver.fetchIssue(repo, num),
        names = fresh.dto.labels.map((l) => l.getValue()),
        freshEvents = this.kanbanLogic.needsEventsForDisambiguation(names)
          ? await this.issueResolver.fetchIssueEvents(repo, num)
          : [];
      const issue =
        freshEvents.length > 0
          ? this.issueResolver.toIssueDto(
              repo,
              {
                number: fresh.raw.issueNumber.getValue(),
                title: fresh.raw.title?.getValue(),
                body: fresh.raw.body?.getValue(),
                state: fresh.raw.state,
                labels: names,
              },
              freshEvents,
            )
          : fresh.dto;
      const latestHasParent = Boolean(fresh.raw.hasParent?.getValue());
      let latestDiffRepo = new FlagVo(false);
      if (latestHasParent) {
        try {
          const latestH = await this.parentLoader.fetchHierarchy(repo, num);
          latestDiffRepo = new FlagVo(
            latestH.parent ? !latestH.parent.repository.equals(repo) : false,
          );
        } catch {
          latestDiffRepo = initDiffRepo;
        }
      }
      return {
        issue: { ...issue, parentInDifferentRepository: latestDiffRepo },
        hasParent: new FlagVo(latestHasParent),
        subIssueCount: new CountVo(fresh.raw.subIssueCount?.getValue() ?? 0),
        parentInDifferentRepository: latestDiffRepo,
        issueEvents: freshEvents,
      };
    };
    return {
      issue: { ...dto, parentInDifferentRepository: initDiffRepo },
      hasParent: h ? Boolean(h.parent) : hasConfirmedParent,
      subIssueCount: h
        ? h.subIssues.length
        : (raw.subIssueCount?.getValue() ?? 0),
      issueEvents: events,
      config,
      eventAction,
      issueComments,
      reloadLatestState,
    };
  }
}
