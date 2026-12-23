import { inject, injectable } from "inversify";
import { TextVo } from "../../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { EvaluateGateReloadableContext } from "../../../handler/interfaces/IEvaluateGateHandler.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IPrBundleLoader } from "../../interfaces/shared/IPrBundleLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";

/** review-gate（evaluate-gate-think / evaluate-gate-apply）のコンテキストを組み立てる。`reloadLatestState` は呼ばれた時のみ API を叩く。 */
@injectable()
export class EvaluateGateContextLoader
  implements IStageContextLoader<EvaluateGateReloadableContext>
{
  constructor(
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.PrBundleLoader)
    private readonly prBundleLoader: IPrBundleLoader,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
  ) {}
  async load(): Promise<EvaluateGateReloadableContext> {
    const repo = this.configSource.repo(),
      ev = this.configSource.readEventPayload(),
      config = await this.configSource.loadPrStageConfig(repo, ev),
      b = await this.prBundleLoader.resolvePrBundle(
        repo,
        ev,
        config.issueKeyPrefix,
      ),
      defaultBranch = await this.configSource.resolveDefaultBranch(repo, ev);
    return {
      pullRequest: b.pr,
      linkedIssue: b.linkedIssue,
      linkedIssueComments: b.linkedIssueComments,
      config,
      defaultBranch,
      runUrl: new TextVo(this.configSource.runUrl(repo)),
      reloadLatestState: async () => {
        const [pr, linked] = await Promise.all([
          this.prApi.get(repo, b.pr.pullRequestNumber),
          b.pr.linkedIssueNumber
            ? this.issueResolver.fetchIssue(repo, b.pr.linkedIssueNumber)
            : null,
        ]);
        return {
          pullRequestState: pr.state,
          pullRequestLabels: pr.labels,
          linkedIssue: linked?.dto ?? null,
          ...(pr.draft ? { pullRequestDraft: pr.draft } : {}),
        };
      },
    };
  }
}
