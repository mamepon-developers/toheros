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
import {
  BranchName,
  CountVo,
  FlagVo,
  IssueStateFilterVo,
  LabelName,
  type RepositorySlug,
  TextVo,
  TrackerScopeVo,
} from "../../../../core/entities/vo/index.ts";
import type { IClientIssueApi } from "../../../client/interfaces/IClientIssueApi.ts";
import type { IClientPullRequestApi } from "../../../client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../../../client/interfaces/IClientRunContext.ts";
import { DI_TYPES } from "../../../DITypes.ts";
import type { DeployAndDiscoverContextDto } from "../../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type {
  IPrMergeLogic,
  LoopMergeTriggerKind,
} from "../../../logic/interfaces/IPrMergeLogic.ts";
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
  private readonly env: NodeJS.ProcessEnv;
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
    @inject(DI_TYPES.ProcessEnv) env: NodeJS.ProcessEnv,
    @inject(DI_TYPES.ClientPullRequestApi)
    _prApi?: IClientPullRequestApi,
    @inject(DI_TYPES.PrMergeLogic)
    private readonly prMergeLogic?: IPrMergeLogic,
    @inject(DI_TYPES.ClientRunContext)
    private readonly runContext?: IClientRunContext,
  ) {
    this.env = env;
  }
  async load(): Promise<DeployAndDiscoverContextDto> {
    const repo = this.configSource.repo(),
      tracker = TrackerScopeVo.fromRepository(repo),
      config = this.configSource.loadConfig(),
      ev = this.configSource.readEventPayload(),
      discoverOnly = this.env.STAGE_DISCOVER_ONLY === "true";

    let mergeTriggerMatched: boolean | undefined,
      mergeTriggerKind: LoopMergeTriggerKind | null | undefined,
      mergedPrSummary: string | undefined,
      skipDeployVerification = false;
    if (ev?.pullRequest) {
      const pr = ev.pullRequest,
        defBranch = this.configSource.resolveDefaultBranch
          ? await this.configSource
              .resolveDefaultBranch(repo, ev)
              .catch(() => null)
          : null,
        isMerged = pr.merged?.getValue() === true;
      if (isMerged && pr.headBranch && pr.baseBranch && this.prMergeLogic) {
        mergeTriggerKind = this.prMergeLogic.classifyLoopMergeTrigger({
          headBranch: pr.headBranch,
          baseBranch: pr.baseBranch,
          defaultBranch: defBranch ?? new BranchName("develop"),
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
        host: new TextVo(this.env.DEPLOY_SSH_HOST),
        user: new TextVo(this.env.DEPLOY_SSH_USER || "ubuntu"),
        privateKey: new TextVo(this.env.DEPLOY_SSH_KEY),
        knownHosts: knownHosts ? new TextVo(knownHosts) : undefined,
        command: new TextVo(this.env.DEPLOY_SSH_COMMAND),
      };
    }
    const [backlog, recent] = await Promise.all([
      this.issueApi.listByLabels(tracker, {
        state: IssueStateFilterVo.Open,
        labels: [new LabelName(LABEL_STATUS_BACKLOG), config.aiLabel],
        limit: new CountVo(AI_BACKLOG_ISSUES_QUERY_LIMIT),
      }),
      this.issueApi.listByLabels(tracker, {
        state: IssueStateFilterVo.All,
        limit: new CountVo(RECENT_ISSUES_DISCOVERY_LIMIT),
      }),
    ]);
    const targetRepo = () =>
      this.requirePrMergeLogic().resolveDiscoveryTargetRepository(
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
      stepSummaryFilePath: this.runContext?.stepSummaryFilePath?.() ?? null,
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
        this.parentLoader.resolveCrossRepoParentTarget?.(repo, n) ??
        Promise.resolve(null),
    };
  }

  /** 親の全 open Issue を取得し、自リポジトリ発・全子発の `ai-discovered` 件数とタイトルを集める。 */
  private async loadParentDiscoveryState(
    parent: RepositorySlug,
    self: RepositorySlug,
  ): Promise<ParentDiscoveryStateDto> {
    const issues = await this.issueApi.listByLabels(
        TrackerScopeVo.fromRepository(parent),
        { state: IssueStateFilterVo.Open, allPages: new FlagVo(true) },
      ),
      bodies = issues.flatMap((i) =>
        i.labels.some((l) => l.getValue().toLowerCase() === LABEL_AI_DISCOVERED)
          ? [i.body]
          : [],
      ),
      logic = this.requirePrMergeLogic();
    return {
      openDiscoveredCount: new CountVo(
        logic.countIssuesDiscoveredFrom(bodies, self),
      ),
      openTotalDiscoveredCount: new CountVo(
        logic.countDiscoveredIssues(bodies),
      ),
      openIssueTitles: issues.flatMap((i) => (i.title ? [i.title] : [])),
    };
  }
  private requirePrMergeLogic(): IPrMergeLogic {
    if (!this.prMergeLogic)
      throw new AppError(ErrorCode.InternalError, "PrMergeLogic is not bound.");
    return this.prMergeLogic;
  }
}
