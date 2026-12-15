import { inject, injectable } from "inversify";
import type {
  ClientEventPayloadDto,
  ClientIssueCommentDto,
  ClientPullRequestDto,
  PullRequestContextDto,
} from "../../../../core/entities/dto/index.ts";
import {
  BodyVo,
  ItemStateVo,
  PullRequestNumber,
  type RepositorySlug,
  TextVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { IPrMergeLogic } from "../../../logic/interfaces/IPrMergeLogic.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type {
  IPrBundleLoader,
  PrBundle,
  PrBundleOptions,
} from "../../interfaces/shared/IPrBundleLoader.ts";

@injectable()
export class PrBundleLoader implements IPrBundleLoader {
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
  ) {
    this.env = env;
  }
  async resolvePrBundle(
    repo: RepositorySlug,
    ev: ClientEventPayloadDto | null,
    issueKeyPrefix: TextVo,
    opts: PrBundleOptions = {},
  ): Promise<PrBundle> {
    let prNumScalar = Number(
      this.env.STAGE_PR_NUMBER ||
        ev?.pullRequest?.pullRequestNumber.getValue() ||
        ev?.workflowRun?.pullRequestNumbers[0]?.getValue() ||
        0,
    );
    if (
      (!Number.isSafeInteger(prNumScalar) || prNumScalar <= 0) &&
      ev?.workflowRun?.headBranch
    ) {
      const found = await this.prApi.findOpenByHead(
        repo,
        ev.workflowRun.headBranch,
      );
      prNumScalar = found?.pullRequestNumber.getValue() ?? 0;
    }
    const prNum = new PullRequestNumber(prNumScalar),
      evPr = ev?.pullRequest?.pullRequestNumber.equals(prNum)
        ? ev.pullRequest
        : null,
      evHead = evPr?.headBranch ?? null,
      evBase = evPr?.baseBranch ?? null,
      canUseEventPr =
        !opts.forceLivePr &&
        evPr !== null &&
        evHead !== null &&
        evBase !== null &&
        (!opts.requireMergeable ||
          evPr.mergeable !== null ||
          evPr.merged?.getValue() === true);
    const raw: ClientPullRequestDto =
      canUseEventPr && evPr && evHead && evBase
        ? {
            pullRequestNumber: prNum,
            state: evPr.state ?? ItemStateVo.Open,
            title: evPr.title ?? new TextVo(""),
            body: evPr.body ?? new BodyVo(""),
            headBranch: evHead,
            headSha: evPr.headSha ?? null,
            baseBranch: evBase,
            labels: evPr.labels,
            mergeable: evPr.mergeable,
            mergeableState: evPr.mergeableState,
            merged: evPr.merged,
          }
        : await this.prApi.get(repo, prNum);
    const linkedNum = this.prMergeLogic.extractLinkedIssueNumber(
        raw.body.getValue(),
        issueKeyPrefix.getValue(),
      ),
      pr: PullRequestContextDto = {
        repository: repo,
        pullRequestNumber: prNum,
        linkedIssueNumber: linkedNum,
        headBranch: raw.headBranch,
        baseBranch: raw.baseBranch,
        title: raw.title,
        body: raw.body,
        labels: raw.labels,
        headSha: "headSha" in raw ? (raw.headSha ?? null) : null,
      },
      base = {
        pr,
        prState: raw.state,
        mergeable: raw.mergeable?.getValue() ?? null,
        mergeableState: raw.mergeableState?.getValue() ?? null,
        prMerged: raw.merged?.getValue() ?? null,
      };
    if (!linkedNum)
      return { ...base, linkedIssue: null, linkedIssueComments: [] };
    const [iss, linkedIssueComments] = await Promise.all([
      this.issueResolver.fetchIssue(repo, linkedNum),
      opts.includeLinkedComments === false
        ? Promise.resolve<ClientIssueCommentDto[]>([])
        : this.issueResolver.fetchTrustedIssueComments(repo, linkedNum),
    ]);
    return { ...base, linkedIssue: iss.dto, linkedIssueComments };
  }
}
