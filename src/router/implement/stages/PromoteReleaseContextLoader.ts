import { inject, injectable } from "inversify";
import {
  LABEL_AUTO_RELEASE_BLOCKED,
  LABEL_AUTO_RELEASE_ELIGIBLE,
} from "../../../../core/entities/constants/index.ts";
import type { PromoteReleaseLatestStateDto } from "../../../../core/entities/dto/index.ts";
import {
  HeadCiStateVo,
  type IssueNumber,
  ItemStateVo,
  type LabelName,
  type PullRequestNumber,
  type RepositorySlug,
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
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
  ) {
    this.env = env;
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
      headCiState = await this.resolveHeadCiStateIfNeeded(
        repo,
        b.pr.pullRequestNumber,
        b.prState,
        b.pr.labels,
        b.pr.headSha,
      ),
      rawAuthFlag = (
        this.env.STAGE_CONFLICT_AI_ENABLED ??
        this.env.STAGE_HAS_ANTHROPIC_AUTH ??
        ""
      ).trim(),
      issueNum = b.linkedIssue?.issueNumber;
    return {
      pullRequest: b.pr,
      prState: b.prState,
      linkedIssue: b.linkedIssue,
      config,
      defaultBranch,
      mergeable: b.mergeable,
      mergeableState: b.mergeableState,
      prMerged: b.prMerged,
      headCiState,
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
      loadParentAdvanceContext: async () =>
        issueNum
          ? this.parentLoader.buildParentAdvanceContext(
              repo,
              config,
              issueNum,
              defaultBranch,
              ev,
            )
          : null,
      loadCrossRepoParentTarget: async () =>
        (issueNum &&
          this.parentLoader.resolveCrossRepoParentTarget?.(repo, issueNum)) ??
        null,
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
      const approved = this.prMergeLogic.resolveLatestApprovedCommitId(reviews),
        headCiState = await this.resolveHeadCiStateIfNeeded(
          repo,
          prNum,
          pr.state,
          pr.labels,
          pr.headSha,
        );
      return {
        prState: pr.state,
        headSha: pr.headSha ?? null,
        approvedCommitId: approved,
        linkedIssue: linked?.dto ?? null,
        prLabels: pr.labels,
        prMerged: pr.merged ?? null,
        headCiState,
      };
    };
  }
  private needsCiOverrideCheck(
    prState: ItemStateVo | unknown,
    labels: readonly LabelName[] | undefined,
    headSha: unknown,
  ): boolean {
    if (!headSha) return false;
    if (prState instanceof ItemStateVo && !prState.equals(ItemStateVo.Open))
      return false;
    if (typeof prState === "string" && prState.toLowerCase() !== "open")
      return false;
    const list = Array.isArray(labels) ? labels : [],
      norm = (l: LabelName | string) =>
        (typeof l === "string" ? l : l.getValue()).trim().toLowerCase(),
      has = (n: string) => list.some((l) => norm(l) === n.toLowerCase());
    return has(LABEL_AUTO_RELEASE_BLOCKED) || !has(LABEL_AUTO_RELEASE_ELIGIBLE);
  }
  private async resolveHeadCiStateIfNeeded(
    repo: RepositorySlug,
    prNum: PullRequestNumber,
    prState: ItemStateVo | unknown,
    labels: readonly LabelName[] | undefined,
    headSha: unknown,
  ): Promise<HeadCiStateVo | null> {
    if (!this.needsCiOverrideCheck(prState, labels, headSha)) return null;
    if (typeof this.prApi.waitForHeadCiState === "function")
      return this.prApi.waitForHeadCiState(repo, prNum);
    const fn =
      this.prApi.waitForHeadCiSucceeded?.bind(this.prApi) ??
      this.prApi.isHeadCiSucceeded?.bind(this.prApi);
    if (!fn) return null;
    const raw: unknown = await fn(repo, prNum),
      ok =
        typeof raw === "object" && raw !== null && "getValue" in raw
          ? Boolean((raw as { getValue(): unknown }).getValue())
          : Boolean(raw);
    return ok ? HeadCiStateVo.Succeeded : HeadCiStateVo.Failed;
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
