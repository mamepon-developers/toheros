import { inject, injectable } from "inversify";
import { UNTRUSTED_ISSUE_PLACEHOLDER } from "../../../../core/entities/constants/index.ts";
import type {
  ClientEventPayloadDto,
  ClientIssueCommentDto,
  ClientIssueDto,
  ClientIssueEventDto,
  IssueContextDto,
} from "../../../../core/entities/dto/index.ts";
import {
  toLabelNameList,
  toOptionalLabelName,
} from "../../../../core/entities/utility/index.ts";
import {
  BodyVo,
  IssueNumber,
  ItemStateVo,
  type RepositorySlug,
  TextVo,
  TrackerScopeVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { IKanbanLogic } from "../../../logic/interfaces/IKanbanLogic.ts";
import type { IRiskLogic } from "../../../logic/interfaces/IRiskLogic.ts";
import type {
  FetchedIssue,
  IIssueContextResolver,
  IssueContextSource,
  ResolvedTriggerIssue,
} from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { ITrustPolicy } from "../../interfaces/shared/ITrustPolicy.ts";

@injectable()
export class IssueContextResolver implements IIssueContextResolver {
  constructor(
    @inject(DI_TYPES.TrustPolicy) private readonly trustPolicy: ITrustPolicy,
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
    @inject(DI_TYPES.KanbanLogic) private readonly kanbanLogic: IKanbanLogic,
    @inject(DI_TYPES.RiskLogic) private readonly riskLogic: IRiskLogic,
  ) {}
  toIssueDto(
    repo: RepositorySlug,
    raw: IssueContextSource,
    events?: readonly ClientIssueEventDto[],
    triggerLabel = "",
  ): IssueContextDto {
    const labels = toLabelNameList(raw.labels),
      triggerLabelVo = toOptionalLabelName(triggerLabel),
      risk = this.riskLogic.extractRiskFromLabels(labels),
      untrusted = raw.untrusted === true;
    return {
      repository: repo,
      issueNumber: new IssueNumber(raw.number),
      state: ItemStateVo.from(raw.state),
      title: new TextVo(
        untrusted ? UNTRUSTED_ISSUE_PLACEHOLDER : (raw.title ?? ""),
      ),
      body: new BodyVo(
        untrusted ? UNTRUSTED_ISSUE_PLACEHOLDER : (raw.body ?? ""),
      ),
      labels,
      status: this.kanbanLogic.resolveLatestStatus(
        labels,
        events,
        triggerLabelVo,
      ),
      impact: risk.impact,
      severity: risk.severity,
    };
  }
  async fetchIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    events?: readonly ClientIssueEventDto[],
    triggerLabel = "",
    screenAuthor = false,
  ): Promise<FetchedIssue> {
    const raw = await this.issueApi.getIssue(
      TrackerScopeVo.fromRepository(repo),
      num,
    );
    return {
      raw,
      dto: this.toIssueDto(
        repo,
        {
          number: raw.issueNumber.getValue(),
          title: raw.title?.getValue(),
          body: raw.body?.getValue(),
          state: raw.state,
          labels: raw.labels,
          untrusted: screenAuthor
            ? !(await this.trustPolicy.isTrustedActor(repo, raw.user))
            : undefined,
        },
        events,
        triggerLabel,
      ),
    };
  }
  fetchIssueEvents(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ClientIssueEventDto[]> {
    return this.issueApi.listEvents(TrackerScopeVo.fromRepository(repo), num);
  }
  fetchTrustedIssueComments(
    repo: RepositorySlug,
    num: IssueNumber,
  ): Promise<ClientIssueCommentDto[]> {
    return this.trustPolicy.listTrustedIssueComments(repo, num);
  }
  async resolveTriggerIssue(
    repo: RepositorySlug,
    num: IssueNumber,
    ev?: ClientEventPayloadDto | null,
    triggerLabel = "",
  ): Promise<ResolvedTriggerIssue> {
    const payload =
        ev === undefined ? this.configSource.readEventPayload() : ev,
      evIssue = payload?.issue;
    if (evIssue?.issueNumber.equals(num)) {
      const events = this.kanbanLogic.needsEventsForDisambiguation(
          evIssue.labels,
          toOptionalLabelName(triggerLabel),
        )
          ? await this.fetchIssueEvents(repo, num)
          : [],
        raw: ClientIssueDto = {
          issueNumber: num,
          nodeId: evIssue.nodeId ?? new TextVo(""),
          state: evIssue.state ?? ItemStateVo.Open,
          title: evIssue.title ?? new TextVo(""),
          body: evIssue.body ?? new BodyVo(""),
          labels: evIssue.labels,
          isPullRequest: evIssue.isPullRequest,
          ...(evIssue.hasParent !== null
            ? { hasParent: evIssue.hasParent }
            : {}),
          ...(evIssue.subIssueCount !== null
            ? { subIssueCount: evIssue.subIssueCount }
            : {}),
          authorAssociation: evIssue.authorAssociation,
          user: evIssue.user,
        };
      return {
        raw,
        events,
        fromEvent: true,
        dto: this.toIssueDto(
          repo,
          {
            number: num.getValue(),
            title: evIssue.title?.getValue(),
            body: evIssue.body?.getValue(),
            state: evIssue.state ?? undefined,
            labels: evIssue.labels,
            untrusted: !(await this.trustPolicy.isTrustedActor(repo, raw.user)),
          },
          events,
          triggerLabel,
        ),
      };
    }
    const events = await this.fetchIssueEvents(repo, num),
      { dto, raw } = await this.fetchIssue(
        repo,
        num,
        events,
        triggerLabel,
        true,
      );
    return { dto, raw, events, fromEvent: false };
  }
}
