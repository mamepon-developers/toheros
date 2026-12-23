import { inject, injectable, optional } from "inversify";
import { UNTRUSTED_ISSUE_PLACEHOLDER } from "../../../../core/entities/constants/index.ts";
import type { DecomposeProjectLatestStateDto } from "../../../../core/entities/dto/index.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  TextVo,
  TrackerScopeVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { DecomposeProjectContextDto } from "../../../handler/interfaces/IDecomposeProjectHandler.ts";
import type { IKanbanLogic } from "../../../logic/interfaces/IKanbanLogic.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { ITrustPolicy } from "../../interfaces/shared/ITrustPolicy.ts";

/** decompose-project ステージのコンテキストを組み立てる。`reloadLatestState` は呼ばれた時のみ API を叩く。 */
@injectable()
export class DecomposeProjectContextLoader
  implements IStageContextLoader<DecomposeProjectContextDto>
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
    @inject(DI_TYPES.TrustPolicy) private readonly trustPolicy: ITrustPolicy,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
  ) {
    this.env = env;
  }
  async load(): Promise<DecomposeProjectContextDto> {
    const repo = this.configSource.repo(),
      config = this.configSource.loadConfig(),
      ev = this.configSource.readEventPayload(),
      num = new IssueNumber(
        Number(
          this.env.STAGE_ISSUE_NUMBER || ev?.issue?.issueNumber.getValue(),
        ),
      ),
      triggerLabel =
        this.env.STAGE_TRIGGER_LABEL || ev?.label?.getValue() || "",
      isIssuesEvent =
        (this.env.STAGE_EVENT_NAME ?? "").trim().toLowerCase() === "issues",
      triggerActorTrustedPromise = ev?.sender
        ? this.trustPolicy.isTrustedActor(repo, ev.sender)
        : Promise.resolve(isIssuesEvent ? false : undefined);
    const [
      { dto, raw, events },
      comments,
      defaultBranch,
      h,
      triggerActorTrusted,
    ] = await Promise.all([
      this.issueResolver.resolveTriggerIssue(repo, num, ev, triggerLabel),
      this.issueResolver.fetchTrustedIssueComments(repo, num),
      this.configSource.resolveDefaultBranch(repo, ev),
      this.parentLoader.fetchHierarchy(repo, num),
      triggerActorTrustedPromise,
    ]);
    const tracker = TrackerScopeVo.fromRepository(repo);
    const wasUntrusted = dto.title.getValue() === UNTRUSTED_ISSUE_PLACEHOLDER;
    const reloadLatestState =
      async (): Promise<DecomposeProjectLatestStateDto> => {
        const [freshIssue, latestH] = await Promise.all([
          this.issueApi.getIssue(tracker, num),
          this.parentLoader.fetchHierarchy(repo, num),
        ]);
        const names = freshIssue.labels.map((l) => l.getValue()),
          freshEvents = this.kanbanLogic.needsEventsForDisambiguation(names)
            ? await this.issueResolver.fetchIssueEvents(repo, num)
            : [];
        const screenAuthor =
          wasUntrusted ||
          freshIssue.authorAssociation !== undefined ||
          freshIssue.user !== undefined;
        const latestIssue = this.issueResolver.toIssueDto(
          repo,
          {
            number: freshIssue.issueNumber.getValue(),
            title: wasUntrusted
              ? UNTRUSTED_ISSUE_PLACEHOLDER
              : freshIssue.title?.getValue(),
            body: wasUntrusted
              ? UNTRUSTED_ISSUE_PLACEHOLDER
              : freshIssue.body?.getValue(),
            state: freshIssue.state,
            labels: freshIssue.labels,
            untrusted: screenAuthor
              ? !(await this.trustPolicy.isTrustedActor(repo, freshIssue.user))
              : undefined,
          },
          freshEvents,
          triggerLabel,
        );
        const rawNodeId =
            freshIssue.nodeId.getValue() || raw.nodeId.getValue() || undefined,
          latestDiffRepo = new FlagVo(
            latestH.parent ? !latestH.parent.repository.equals(repo) : false,
          );
        return {
          issue: {
            ...latestIssue,
            parentInDifferentRepository: latestDiffRepo,
          },
          issueNodeId: rawNodeId ? new TextVo(rawNodeId) : undefined,
          issueEvents: freshEvents,
          hasParent: new FlagVo(
            Boolean(latestH.parent) ||
              Boolean(freshIssue.hasParent?.getValue()),
          ),
          parentInDifferentRepository: latestDiffRepo,
          existingSubIssueCount: new CountVo(
            Math.max(
              latestH.subIssues.length,
              freshIssue.subIssueCount?.getValue() ?? 0,
            ),
          ),
          existingSubIssues: latestH.subIssues,
        };
      };
    const initDiffRepo = new FlagVo(
      h.parent ? !h.parent.repository.equals(repo) : false,
    );
    return {
      issue: { ...dto, parentInDifferentRepository: initDiffRepo },
      issueNodeId: raw.nodeId.getValue() || undefined,
      config,
      defaultBranch,
      triggerLabel,
      ...(triggerActorTrusted !== undefined ? { triggerActorTrusted } : {}),
      issueEvents: events,
      issueComments: comments,
      hasParent: Boolean(h.parent) || Boolean(raw.hasParent?.getValue()),
      existingSubIssueCount: h.subIssues.length,
      existingSubIssues: h.subIssues,
      ...(config.repositories?.children.length
        ? {
            childRepositories: config.repositories.children.map((c) =>
              c.slug.getValue(),
            ),
          }
        : {}),
      runUrl: this.configSource.runUrl(repo),
      reloadParentBody: async () =>
        (await this.issueResolver.fetchIssue(repo, num)).dto.body.getValue(),
      reloadLatestState,
    };
  }
}
