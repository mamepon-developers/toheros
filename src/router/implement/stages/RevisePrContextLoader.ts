import { inject, injectable } from "inversify";
import type {
  RevisePrContextDto,
  RevisePrLatestStateDto,
} from "../../../../core/entities/dto/index.ts";
import {
  isFailedCiConclusion,
  isToherosOwnWorkflow,
} from "../../../../core/entities/utility/index.ts";
import {
  CountVo,
  EventActionVo,
  FlagVo,
  type IssueNumber,
  type PullRequestNumber,
  type RepositorySlug,
  TextVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { RevisePrReloadableContext } from "../../../handler/interfaces/IRevisePrHandler.ts";
import type { IRevisePrContextLoader } from "../../interfaces/IRevisePrContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IPrBundleLoader } from "../../interfaces/shared/IPrBundleLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { ITrustPolicy } from "../../interfaces/shared/ITrustPolicy.ts";
import {
  buildSkippedCiRevisePrContext,
  countPriorRevisionComments,
} from "./RevisePrBundleSerializer.ts";

/** revise-pr ステージのコンテキストを組み立てる。信頼済みレビュー / コメントおよび失敗 Check Run 要約を扱う。 */
@injectable()
export class RevisePrContextLoader implements IRevisePrContextLoader {
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.PrBundleLoader)
    private readonly prBundleLoader: IPrBundleLoader,
    @inject(DI_TYPES.TrustPolicy) private readonly trustPolicy: ITrustPolicy,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
  ) {
    this.env = env;
  }
  private skippedCiContext(
    repo: RepositorySlug,
  ): RevisePrContextDto & RevisePrReloadableContext {
    return buildSkippedCiRevisePrContext(
      repo,
      this.configSource.loadConfig(),
      this.configSource.commitAuthor(),
      this.configSource.runUrl(repo),
      this.env.STAGE_ARTIFACT_DIR?.trim(),
    );
  }
  async load(): Promise<RevisePrContextDto & RevisePrReloadableContext> {
    const repo = this.configSource.repo(),
      ev = this.configSource.readEventPayload();
    await this.trustPolicy.assertTrustedReviewTrigger(repo, ev, this.prApi);
    const wr = ev?.workflowRun ?? null,
      isCiTrigger = Boolean(wr && !ev?.review);
    if (isCiTrigger && wr) {
      const ownWf = isToherosOwnWorkflow({
        name: wr.name?.getValue(),
        path: wr.path?.getValue(),
        referencedWorkflowPaths: (wr.referencedWorkflowPaths ?? []).map((p) =>
          p.getValue(),
        ),
      });
      if (
        ownWf ||
        !ev?.action?.equals(EventActionVo.Completed) ||
        !isFailedCiConclusion(wr.conclusion?.getValue())
      )
        return this.skippedCiContext(repo);
      let prNumRaw = Number(
        this.env.STAGE_PR_NUMBER ||
          ev?.pullRequest?.pullRequestNumber.getValue() ||
          wr.pullRequestNumbers[0]?.getValue() ||
          0,
      );
      if (
        (!Number.isSafeInteger(prNumRaw) || prNumRaw <= 0) &&
        wr.headBranch &&
        typeof this.prApi.findOpenByHead === "function"
      ) {
        prNumRaw =
          (
            await this.prApi.findOpenByHead(repo, wr.headBranch)
          )?.pullRequestNumber.getValue() ?? 0;
      }
      if (!Number.isSafeInteger(prNumRaw) || prNumRaw <= 0)
        return this.skippedCiContext(repo);
    }
    const config = await this.configSource.loadPrStageConfig(repo, ev),
      b = await this.prBundleLoader.resolvePrBundle(
        repo,
        ev,
        config.issueKeyPrefix,
      ),
      prNum = b.pr.pullRequestNumber,
      staleSha = Boolean(
        isCiTrigger &&
          wr?.headSha &&
          b.pr.headSha &&
          !wr.headSha.equals(b.pr.headSha),
      ),
      [reviews, inlineComments, prComments, failedCheckRuns] =
        await Promise.all([
          this.trustPolicy.filterTrusted(
            repo,
            await this.prApi.listReviews(repo, prNum),
            this.prApi,
          ),
          this.trustPolicy.filterTrusted(
            repo,
            await this.prApi.listReviewComments(repo, prNum),
            this.prApi,
          ),
          typeof this.prApi.listComments === "function"
            ? this.prApi.listComments(repo, prNum)
            : Promise.resolve([]),
          staleSha || typeof this.prApi.listFailedCheckRuns !== "function"
            ? Promise.resolve([])
            : this.prApi.listFailedCheckRuns(repo, prNum, b.pr.headSha),
        ]),
      artifactDir = this.env.STAGE_ARTIFACT_DIR?.trim(),
      selfApp = this.prApi.getSelfAppIdentity?.() ?? null;
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      linkedIssueComments: b.linkedIssueComments,
      config,
      reviews,
      inlineComments,
      targetReviewId: this.env.STAGE_REVIEW_ID
        ? new CountVo(
            Math.max(0, Math.trunc(Number(this.env.STAGE_REVIEW_ID)) || 0),
          )
        : null,
      failedCheckRuns,
      isCiFailureTrigger: new FlagVo(isCiTrigger),
      priorRevisionCount: new CountVo(
        countPriorRevisionComments(prComments, selfApp),
      ),
      commitAuthor: this.configSource.commitAuthor(),
      runUrl: new TextVo(this.configSource.runUrl(repo)),
      artifactDir: artifactDir ? new TextVo(artifactDir) : undefined,
      reloadLatestState: this.createReloader(
        repo,
        prNum,
        b.pr.linkedIssueNumber,
      ),
    };
  }
  createReloader(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
    linkedIssueNumber: IssueNumber | null | undefined,
  ): () => Promise<RevisePrLatestStateDto> {
    return async () => {
      const [pr, linked] = await Promise.all([
        this.prApi.get(repo, prNum),
        linkedIssueNumber
          ? this.issueResolver.fetchIssue(repo, linkedIssueNumber)
          : null,
      ]);
      return {
        prState: pr.state,
        headSha: pr.headSha ?? null,
        linkedIssue: linked?.dto ?? null,
      };
    };
  }
}
