import { inject, injectable, optional } from "inversify";
import type { PromoteReleaseLatestStateDto } from "../../../../core/entities/dto/index.ts";
import type {
  IssueNumber,
  PullRequestNumber,
  RepositorySlug,
} from "../../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type {
  PromoteReleaseContextDto,
  PromoteReleaseReloadableContext,
} from "../../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { IPrMergeLogic } from "../../../logic/interfaces/IPrMergeLogic.ts";
import type { IPromoteReleaseContextLoader } from "../../interfaces/IPromoteReleaseContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IPrBundleLoader } from "../../interfaces/shared/IPrBundleLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";
import type { ITrustPolicy } from "../../interfaces/shared/ITrustPolicy.ts";

/** promote-release ステージのコンテキストを組み立てる。承認は信頼済みレビューのみ対象。 */
@injectable()
export class PromoteReleaseContextLoader
  implements IPromoteReleaseContextLoader
{
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.PrBundleLoader)
    private readonly prBundleLoader: IPrBundleLoader,
    @inject(DI_TYPES.ParentProjectContextLoader)
    private readonly parentLoader: IParentProjectContextLoader,
    @inject(DI_TYPES.TrustPolicy) private readonly trustPolicy: ITrustPolicy,
    @inject(DI_TYPES.PrMergeLogic) private readonly prMergeLogic: IPrMergeLogic,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.ProcessEnv) @optional() env?: NodeJS.ProcessEnv,
  ) {
    this.env = env ?? {};
  }
  async load(): Promise<
    PromoteReleaseContextDto & PromoteReleaseReloadableContext
  > {
    const repo = this.configSource.repo(),
      ev = this.configSource.readEventPayload();
    await this.trustPolicy.assertTrustedReviewTrigger(repo, ev, this.prApi);
    const config = await this.configSource.loadPrStageConfig(repo, ev),
      [b, defaultBranch] = await Promise.all([
        this.prBundleLoader.resolvePrBundle(repo, ev, config.issueKeyPrefix, {
          requireMergeable: true,
          includeLinkedComments: false,
        }),
        this.configSource.resolveDefaultBranch(repo, ev),
      ]),
      rawAuthFlag = (
        this.env.STAGE_CONFLICT_AI_ENABLED ??
        this.env.STAGE_HAS_ANTHROPIC_AUTH ??
        ""
      ).trim();
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      config,
      defaultBranch,
      mergeable: b.mergeable,
      mergeableState: b.mergeableState,
      prMerged: b.prMerged,
      hasAnthropicAuth:
        rawAuthFlag === "true"
          ? true
          : rawAuthFlag === "false"
            ? false
            : undefined,
      commitAuthor: this.configSource.commitAuthor(),
      runUrl: this.configSource.runUrl(repo),
      artifactDir: this.env.STAGE_ARTIFACT_DIR?.trim() || undefined,
      reloadLatestState: this.createReloader(
        repo,
        b.pr.pullRequestNumber,
        b.pr.linkedIssueNumber,
      ),
      loadParentAdvanceContext: () =>
        b.linkedIssue
          ? this.parentLoader.buildParentAdvanceContext(
              repo,
              config,
              b.linkedIssue.issueNumber,
              defaultBranch,
              ev,
            )
          : Promise.resolve(null),
    };
  }
  createReloader(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
    linkedIssueNumber: IssueNumber | null | undefined,
  ): () => Promise<PromoteReleaseLatestStateDto> {
    return async () => {
      const [pr, reviews, linked] = await Promise.all([
        this.prApi.get(repo, prNum),
        this.listTrustedReviews(repo, prNum),
        linkedIssueNumber
          ? this.issueResolver.fetchIssue(repo, linkedIssueNumber)
          : null,
      ]);
      // 最新の有効な（write+ による）APPROVED レビュー。後続の CHANGES_REQUESTED / DISMISSED で失効する。
      const approved = this.prMergeLogic.resolveLatestApprovedCommitId(reviews);
      return {
        prState: pr.state,
        headSha: pr.headSha ?? null,
        approvedCommitId: approved,
        linkedIssue: linked?.dto ?? null,
        prLabels: pr.labels,
        prMerged: pr.merged ?? null,
      };
    };
  }
  private async listTrustedReviews(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
  ) {
    return this.trustPolicy.filterTrusted(
      repo,
      await this.prApi.listReviews(repo, prNum),
      this.prApi,
    );
  }
}
