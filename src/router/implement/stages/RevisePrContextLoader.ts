import { inject, injectable, optional } from "inversify";
import type {
  RevisePrContextDto,
  RevisePrLatestStateDto,
} from "../../../../core/entities/dto/index.ts";
import {
  CountVo,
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

/** revise-pr ステージのコンテキストを組み立てる。信頼済みレビュー / コメントのみを扱う。 */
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
    @inject(DI_TYPES.ProcessEnv) @optional() env?: NodeJS.ProcessEnv,
  ) {
    this.env = env ?? {};
  }
  async load(): Promise<RevisePrContextDto & RevisePrReloadableContext> {
    const repo = this.configSource.repo(),
      ev = this.configSource.readEventPayload();
    await this.trustPolicy.assertTrustedReviewTrigger(repo, ev, this.prApi);
    // PR 系のため設定はベースブランチから読む。
    const config = await this.configSource.loadPrStageConfig(repo, ev),
      b = await this.prBundleLoader.resolvePrBundle(
        repo,
        ev,
        config.issueKeyPrefix,
      ),
      prNum = b.pr.pullRequestNumber;
    const [reviews, inlineComments] = await Promise.all([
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
    ]);
    const artifactDir = this.env.STAGE_ARTIFACT_DIR?.trim();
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
