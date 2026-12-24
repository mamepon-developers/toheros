import { inject, injectable } from "inversify";
import {
  AI_BACKLOG_ISSUES_QUERY_LIMIT,
  LABEL_AI_DISCOVERED,
  LABEL_STATUS_BACKLOG,
  RECENT_ISSUES_DISCOVERY_LIMIT,
} from "../../../../core/entities/constants/index.ts";
import type { ParentDiscoveryStateDto } from "../../../../core/entities/dto/index.ts";
import { AppError, ErrorCode } from "../../../../core/entities/errors/index.ts";
import type { IShellExecutor } from "../../../../core/entities/utility/index.ts";
import * as vo from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../../../client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { DeployAndDiscoverContextDto } from "../../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { IDiscoveryLogic } from "../../../logic/interfaces/IDiscoveryLogic.ts";
import type {
  IReleasePromotionLogic,
  LoopMergeTriggerKind,
} from "../../../logic/interfaces/IReleasePromotionLogic.ts";
import type { IRiskLogic } from "../../../logic/interfaces/IRiskLogic.ts";
import type { IStageContextLoader } from "../../interfaces/IStageContextLoader.ts";
import type { IIssueContextResolver } from "../../interfaces/shared/IIssueContextResolver.ts";
import type { IParentProjectContextLoader } from "../../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../../interfaces/shared/IRouterConfigSource.ts";

/** DeployAndDiscover ステージのコンテキストを組み立てる（3 種の PR マージ + workflow_dispatch 対応）。 */
@injectable()
export class DeployAndDiscoverContextLoader
  implements IStageContextLoader<DeployAndDiscoverContextDto>
{
  constructor(
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.IssueContextResolver)
    private readonly issueResolver: IIssueContextResolver,
    @inject(DI_TYPES.ParentProjectContextLoader)
    private readonly parentLoader: IParentProjectContextLoader,
    @inject(DI_TYPES.RiskLogic) _riskLogic: IRiskLogic,
    @inject(DI_TYPES.ShellExecutor) _shell: IShellExecutor,
    @inject(DI_TYPES.ClientIssueApi)
    private readonly issueApi: IClientIssueApi,
    @inject(DI_TYPES.ProcessEnv) private readonly env: NodeJS.ProcessEnv,
    @inject(DI_TYPES.ClientPullRequestApi) _prApi?: IClientPullRequestApi,
    @inject(DI_TYPES.DiscoveryLogic) private readonly disc?: IDiscoveryLogic,
    @inject(DI_TYPES.ReleasePromotionLogic)
    private readonly relPromo?: IReleasePromotionLogic,
    @inject(DI_TYPES.ClientRunContext)
    private readonly runContext?: IClientRunContext,
  ) {}
  async load(): Promise<DeployAndDiscoverContextDto> {
    const repo = this.configSource.repo(),
      tracker = vo.TrackerScopeVo.fromRepository(repo),
      config = this.configSource.loadConfig(),
      ev = this.configSource.readEventPayload(),
      discoverOnly = this.env.STAGE_DISCOVER_ONLY === "true";

    let mergeTriggerMatched: boolean | undefined,
      mergeTriggerKind: LoopMergeTriggerKind | null | undefined,
      mergedPrSummary: string | undefined,
      skipDeployVerification = false;
    if (ev?.pullRequest) {
      const pr = ev.pullRequest,
        defBranch = await this.configSource
          .resolveDefaultBranch(repo, ev)
          .catch(() => null),
        isMerged = pr.merged?.getValue() === true;
      if (isMerged && pr.headBranch && pr.baseBranch && this.relPromo) {
        mergeTriggerKind = this.relPromo.classifyLoopMergeTrigger({
          headBranch: pr.headBranch,
          baseBranch: pr.baseBranch,
          defaultBranch: defBranch ?? new vo.BranchName("develop"),
          projectBasePattern: config.branches.projectBase,
          tagPattern: config.branches.tag,
        });
        mergeTriggerMatched = mergeTriggerKind !== null;
        skipDeployVerification =
          !mergeTriggerMatched || mergeTriggerKind === "child_to_project_base";
        mergedPrSummary =
          `#${pr.pullRequestNumber.getValue()} ${pr.title?.getValue() ?? ""} (${pr.headBranch.getValue()} -> ${pr.baseBranch.getValue()})`.trim();
      } else {
        mergeTriggerKind = null;
        mergeTriggerMatched = false;
        skipDeployVerification = true;
      }
    }

    let sshDeploy: DeployAndDiscoverContextDto["sshDeploy"] = null;
    if (
      this.env.DEPLOY_SSH_HOST &&
      this.env.DEPLOY_SSH_KEY &&
      this.env.DEPLOY_SSH_COMMAND
    ) {
      const knownHosts = this.env.DEPLOY_SSH_KNOWN_HOSTS?.trim();
      sshDeploy = {
        host: new vo.TextVo(this.env.DEPLOY_SSH_HOST),
        user: new vo.TextVo(this.env.DEPLOY_SSH_USER || "ubuntu"),
        privateKey: new vo.TextVo(this.env.DEPLOY_SSH_KEY),
        knownHosts: knownHosts ? new vo.TextVo(knownHosts) : undefined,
        command: new vo.TextVo(this.env.DEPLOY_SSH_COMMAND),
      };
    }
    const [backlog, recent] = await Promise.all([
      this.issueApi.listByLabels(tracker, {
        state: vo.IssueStateFilterVo.Open,
        labels: [new vo.LabelName(LABEL_STATUS_BACKLOG), config.aiLabel],
        limit: new vo.CountVo(AI_BACKLOG_ISSUES_QUERY_LIMIT),
      }),
      this.issueApi.listByLabels(tracker, {
        state: vo.IssueStateFilterVo.All,
        limit: new vo.CountVo(RECENT_ISSUES_DISCOVERY_LIMIT),
      }),
    ]);
    const targetRepo = () =>
      this.requireDiscovery().resolveDiscoveryTargetRepository(
        config.repositories,
        repo,
      );
    return {
      repository: repo,
      config,
      discoverOnly,
      releaseTargets: [],
      openAiBacklogCount: backlog.length,
      recentIssueTitles: recent
        .map((i) => i.title?.getValue() ?? "")
        .filter(Boolean),
      // 親の読み取り失敗がデプロイ検証を妨げないよう、ハンドラーが必要になるまで読まない。
      loadParentConfig: () => this.configSource.loadRemoteConfig(targetRepo()),
      loadParentDiscoveryState: () =>
        this.loadParentDiscoveryState(targetRepo(), repo),
      stepSummaryFilePath: this.runContext
        ? this.runContext.stepSummaryFilePath()
        : null,
      ...(mergeTriggerMatched !== undefined ? { mergeTriggerMatched } : {}),
      ...(mergeTriggerKind !== undefined ? { mergeTriggerKind } : {}),
      ...(mergedPrSummary !== undefined ? { mergedPrSummary } : {}),
      ...(skipDeployVerification ? { skipDeployVerification: true } : {}),
      sshDeploy,
      runUrl: this.configSource.runUrl(repo),
      loadLatestIssue: async (n) =>
        (await this.issueResolver.fetchIssue(repo, n)).dto,
      loadParentAdvanceContext: (n) =>
        this.parentLoader.buildParentAdvanceContext(
          repo,
          config,
          n,
          undefined,
          ev,
        ),
      loadCrossRepoParentTarget: (n) =>
        this.parentLoader.resolveCrossRepoParentTarget(repo, n),
    };
  }

  /** 親の全 open Issue を取得し、自リポジトリ発・全子発の `ai-discovered` 件数とタイトルを集める。 */
  private async loadParentDiscoveryState(
    parent: vo.RepositorySlug,
    self: vo.RepositorySlug,
  ): Promise<ParentDiscoveryStateDto> {
    const issues = await this.issueApi.listByLabels(
        vo.TrackerScopeVo.fromRepository(parent),
        { state: vo.IssueStateFilterVo.Open, allPages: new vo.FlagVo(true) },
      ),
      bodies = issues.flatMap((i) =>
        i.labels.some((l) => l.getValue().toLowerCase() === LABEL_AI_DISCOVERED)
          ? [i.body]
          : [],
      ),
      logic = this.requireDiscovery();
    return {
      openDiscoveredCount: new vo.CountVo(
        logic.countIssuesDiscoveredFrom(bodies, self),
      ),
      openTotalDiscoveredCount: new vo.CountVo(
        logic.countDiscoveredIssues(bodies),
      ),
      openIssueTitles: issues.flatMap((i) => (i.title ? [i.title] : [])),
    };
  }
  private requireDiscovery(): IDiscoveryLogic {
    if (!this.disc)
      throw new AppError(
        ErrorCode.InternalError,
        "DiscoveryLogic is not bound.",
      );
    return this.disc;
  }
}
