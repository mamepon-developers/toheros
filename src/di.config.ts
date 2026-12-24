import "reflect-metadata";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter } from "node:path";
import { Container } from "inversify";
import {
  CLAUDE_CLI_CACHE_DIR_SUFFIX,
  CLAUDE_CODE_NPM_PACKAGE,
  CONFIG_PATH_CANDIDATES,
  DEFAULT_TRACKER_PROVIDER,
} from "../core/entities/constants/index.ts";
import type { TranslateReadmeContextDto } from "../core/entities/dto/index.ts";
import {
  AppError,
  ErrorCode,
  type LogicResult,
} from "../core/entities/errors/index.ts";
import {
  type ClaudeCliSetupFn,
  GitHubHttpClient,
  type IGitHubHttpClient,
  type ILogger,
  type IRunContext,
  type IShellExecutor,
  type ITemplateRenderer,
  Logger,
  parseLogLevel,
  RunContext,
  ShellExecutor,
  TemplateRenderer,
} from "../core/entities/utility/index.ts";
import {
  CommitSha,
  TextVo,
  type TrackerProvider,
} from "../core/entities/vo/index.ts";
import { GitHubActionsRunContext } from "./client/implement/GitHubActionsRunContext.ts";
import { GitHubCheckRunApi } from "./client/implement/GitHubCheckRunApi.ts";
import { GitHubIssueApi } from "./client/implement/GitHubIssueApi.ts";
import { GitHubLabelApi } from "./client/implement/GitHubLabelApi.ts";
import { GitHubProjectBoardApi } from "./client/implement/GitHubProjectBoardApi.ts";
import { GitHubPullRequestApi } from "./client/implement/GitHubPullRequestApi.ts";
import { GitHubPullRequestLabelApi } from "./client/implement/GitHubPullRequestLabelApi.ts";
import { GitHubRepositoryFileApi } from "./client/implement/GitHubRepositoryFileApi.ts";
import { GitHubWorkflowDispatchApi } from "./client/implement/GitHubWorkflowDispatchApi.ts";
import { DI_TYPES } from "./DITypes.ts";
import { AdvanceParentProjectHandler } from "./handler/implement/AdvanceParentProjectHandler.ts";
import { AutoMergeGate3Handler } from "./handler/implement/AutoMergeGate3Handler.ts";
import { DecomposeProjectHandler } from "./handler/implement/DecomposeProjectHandler.ts";
import { DeployAndDiscoverHandler } from "./handler/implement/DeployAndDiscoverHandler.ts";
import { EvaluateGateHandler } from "./handler/implement/EvaluateGateHandler.ts";
import { ImplementApplyHandler } from "./handler/implement/ImplementApplyHandler.ts";
import { ImplementApplySupport } from "./handler/implement/ImplementApplySupport.ts";
import { ImplementDecideHandler } from "./handler/implement/ImplementDecideHandler.ts";
import { ImplementHandler } from "./handler/implement/ImplementHandler.ts";
import { ImplementThinkHandler } from "./handler/implement/ImplementThinkHandler.ts";
import { PromoteReleaseApplyHandler } from "./handler/implement/PromoteReleaseApplyHandler.ts";
import { PromoteReleaseEffects } from "./handler/implement/PromoteReleaseEffects.ts";
import { PromoteReleaseHandler } from "./handler/implement/PromoteReleaseHandler.ts";
import { PromoteReleasePrepareHandler } from "./handler/implement/PromoteReleasePrepareHandler.ts";
import { PromoteReleaseSupport } from "./handler/implement/PromoteReleaseSupport.ts";
import { PromoteReleaseThinkHandler } from "./handler/implement/PromoteReleaseThinkHandler.ts";
import { ResolveCacheHandler } from "./handler/implement/ResolveCacheHandler.ts";
import { ReviseDecideHandler } from "./handler/implement/ReviseDecideHandler.ts";
import { RevisePrApplySupport } from "./handler/implement/RevisePrApplySupport.ts";
import { RevisePrHandler } from "./handler/implement/RevisePrHandler.ts";
import { RevisePrThinkHandler } from "./handler/implement/RevisePrThinkHandler.ts";
import { SyncKanbanHandler } from "./handler/implement/SyncKanbanHandler.ts";
import { TokenScopeHandler } from "./handler/implement/TokenScopeHandler.ts";
import { TranslateReadmeHandler } from "./handler/implement/TranslateReadmeHandler.ts";
import { WriteSpecHandler } from "./handler/implement/WriteSpecHandler.ts";
import type { ITranslateReadmeHandler } from "./handler/interfaces/ITranslateReadmeHandler.ts";
import { BranchLogic } from "./logic/implement/BranchLogic.ts";
import { BranchNamingLogic } from "./logic/implement/BranchNamingLogic.ts";
import { CacheLogic } from "./logic/implement/CacheLogic.ts";
import { ConfigLogic } from "./logic/implement/ConfigLogic.ts";
import { CostDashboardLogic } from "./logic/implement/CostDashboardLogic.ts";
import { CostDashboardRenderLogic } from "./logic/implement/CostDashboardRenderLogic.ts";
import { DecompositionLogic } from "./logic/implement/DecompositionLogic.ts";
import { DiffGuardrailLogic } from "./logic/implement/DiffGuardrailLogic.ts";
import { DiscoveryLogic } from "./logic/implement/DiscoveryLogic.ts";
import { EngineOriginLogic } from "./logic/implement/EngineOriginLogic.ts";
import { EvaluateGateThinkResultLogic } from "./logic/implement/EvaluateGateThinkResultLogic.ts";
import { ExecutionProfileLogic } from "./logic/implement/ExecutionProfileLogic.ts";
import { FileBundleLogic } from "./logic/implement/FileBundleLogic.ts";
import { HierarchyTermLogic } from "./logic/implement/HierarchyTermLogic.ts";
import { KanbanLogic } from "./logic/implement/KanbanLogic.ts";
import { ParentAggregationLogic } from "./logic/implement/ParentAggregationLogic.ts";
import { ParentSplitLogic } from "./logic/implement/ParentSplitLogic.ts";
import { PatchVerificationLogic } from "./logic/implement/PatchVerificationLogic.ts";
import { ProtectedPathLogic } from "./logic/implement/ProtectedPathLogic.ts";
import { ReadmeTranslationLogic } from "./logic/implement/ReadmeTranslationLogic.ts";
import { ReleasePromotionLogic } from "./logic/implement/ReleasePromotionLogic.ts";
import { RevisionLogic } from "./logic/implement/RevisionLogic.ts";
import { RiskLogic } from "./logic/implement/RiskLogic.ts";
import { StateTransitionLogic } from "./logic/implement/StateTransitionLogic.ts";
import { SyncLogic } from "./logic/implement/SyncLogic.ts";
import { TokenScopeLogic } from "./logic/implement/TokenScopeLogic.ts";
import { VersionLogic } from "./logic/implement/VersionLogic.ts";
import { WorkflowPinLogic } from "./logic/implement/WorkflowPinLogic.ts";
import type { ICacheLogic } from "./logic/interfaces/ICacheLogic.ts";
import type { IConfigLogic } from "./logic/interfaces/IConfigLogic.ts";
import { ActionOutputPresenter } from "./presenter/implement/ActionOutputPresenter.ts";
import { CrossRepoDispatchPresenter } from "./presenter/implement/CrossRepoDispatchPresenter.ts";
import { IssuePresenter } from "./presenter/implement/IssuePresenter.ts";
import { KanbanPresenter } from "./presenter/implement/KanbanPresenter.ts";
import { PullRequestPresenter } from "./presenter/implement/PullRequestPresenter.ts";
import { ClaudeRepositoryImpl } from "./repository/implement/ClaudeRepositoryImpl.ts";
import { OidcAuthProviderImpl } from "./repository/implement/OidcAuthProviderImpl.ts";
import { IssueContextResolver } from "./router/implement/shared/IssueContextResolver.ts";
import { ParentProjectContextLoader } from "./router/implement/shared/ParentProjectContextLoader.ts";
import { PrBundleLoader } from "./router/implement/shared/PrBundleLoader.ts";
import { RouterConfigSource } from "./router/implement/shared/RouterConfigSource.ts";
import { ThinkPatchArtifactReader } from "./router/implement/shared/ThinkPatchArtifactReader.ts";
import { TrustPolicy } from "./router/implement/shared/TrustPolicy.ts";
import { AcceptanceContextLoader } from "./router/implement/stages/AcceptanceContextLoader.ts";
import { AutoMergeGate3ContextLoader } from "./router/implement/stages/AutoMergeGate3ContextLoader.ts";
import { DecomposeProjectContextLoader } from "./router/implement/stages/DecomposeProjectContextLoader.ts";
import { DeployAndDiscoverContextLoader } from "./router/implement/stages/DeployAndDiscoverContextLoader.ts";
import { EvaluateGateBundleLoader } from "./router/implement/stages/EvaluateGateBundleLoader.ts";
import { EvaluateGateContextLoader } from "./router/implement/stages/EvaluateGateContextLoader.ts";
import { ImplementBundleLoader } from "./router/implement/stages/ImplementBundleLoader.ts";
import { ImplementContextLoader } from "./router/implement/stages/ImplementContextLoader.ts";
import { PromoteReleaseBundleLoader } from "./router/implement/stages/PromoteReleaseBundleLoader.ts";
import { PromoteReleaseContextLoader } from "./router/implement/stages/PromoteReleaseContextLoader.ts";
import { ResolveCacheContextLoader } from "./router/implement/stages/ResolveCacheContextLoader.ts";
import { RevisePrBundleLoader } from "./router/implement/stages/RevisePrBundleLoader.ts";
import { RevisePrContextLoader } from "./router/implement/stages/RevisePrContextLoader.ts";
import { SyncKanbanContextLoader } from "./router/implement/stages/SyncKanbanContextLoader.ts";
import { TokenScopeContextLoader } from "./router/implement/stages/TokenScopeContextLoader.ts";
import { WriteSpecContextLoader } from "./router/implement/stages/WriteSpecContextLoader.ts";
import { WorkflowContextLoader } from "./router/implement/WorkflowContextLoader.ts";
import { WorkflowRouter } from "./router/implement/WorkflowRouter.ts";
import {
  type IWorkflowRouter,
  WORKFLOW_STAGES,
  type WorkflowStageName,
} from "./router/interfaces/IWorkflowRouter.ts";
import { GitPublisher } from "./workspace/implement/GitPublisher.ts";
import { GitWorkspace } from "./workspace/implement/GitWorkspace.ts";
import { WorkspaceFileReader } from "./workspace/implement/WorkspaceFileReader.ts";

/**
 * Builds the lazy Claude Code CLI setup: detects `claude` on PATH, plans via
 * `ICacheLogic.planClaudeCliInstall`, installs when needed and prepends the bin dir to `PATH`.
 * The cache prefix honours `AI_LOOP_CLAUDE_CLI_PREFIX` (passed by `reusable-*.yml`) first, then the
 * legacy `CLAUDE_CLI_CACHE_PREFIX`. `pathEnv` stays `process.env` because the OIDC auth env is built from it.
 */
export function createClaudeCliSetup(
  cacheLogic: ICacheLogic,
  shell: IShellExecutor,
  env: NodeJS.ProcessEnv = process.env,
  fileExists: (path: string) => boolean = existsSync,
  pathEnv: NodeJS.ProcessEnv = process.env,
): ClaudeCliSetupFn {
  return () => {
    const prefix = (
      env.AI_LOOP_CLAUDE_CLI_PREFIX ??
      env.CLAUDE_CLI_CACHE_PREFIX ??
      `${homedir()}${CLAUDE_CLI_CACHE_DIR_SUFFIX}`
    ).trim();
    let claudeOnPath = false;
    try {
      claudeOnPath = Boolean(shell.capture("command -v claude"));
    } catch {
      claudeOnPath = false;
    }
    const plan = cacheLogic.planClaudeCliInstall({
      claudeOnPath,
      prefix,
      cachedBinaryExists: Boolean(prefix && fileExists(`${prefix}/bin/claude`)),
      packageName: CLAUDE_CODE_NPM_PACKAGE,
    });
    if (plan.action.getValue() === "install")
      shell.run(plan.command.getValue());
    const binDir = plan.binDir.getValue();
    if (binDir && !(pathEnv.PATH ?? "").split(delimiter).includes(binDir))
      pathEnv.PATH = `${binDir}${delimiter}${pathEnv.PATH ?? ""}`;
  };
}

/** 設定ファイルから `tracker.provider` を解決する（未指定・読込不能・不正値は `github`）。 */
export function resolveTrackerProvider(
  env: NodeJS.ProcessEnv = process.env,
): TrackerProvider {
  const logic = new ConfigLogic(new BranchLogic());
  try {
    const p =
      env.STAGE_CONFIG_PATH ||
      (CONFIG_PATH_CANDIDATES.find((c) => existsSync(c)) ??
        CONFIG_PATH_CANDIDATES[0]);
    if (!existsSync(p)) return DEFAULT_TRACKER_PROVIDER;
    return logic
      .normalizeConfig(logic.parseConfigJson(readFileSync(p, "utf8"), p))
      .trackerProvider.getValue();
  } catch {
    return DEFAULT_TRACKER_PROVIDER;
  }
}

/** チケット・ボード・ラベル系 `IClient*` の provider 別バインド先。jira は具象未実装のため明示エラー。 */
function resolveTrackerBindings(
  provider: TrackerProvider,
): ReadonlyArray<readonly [symbol, unknown]> {
  if (provider === "github")
    return [
      [DI_TYPES.ClientLabelApi, GitHubLabelApi],
      [DI_TYPES.ClientIssueApi, GitHubIssueApi],
      [DI_TYPES.ClientBoardApi, GitHubProjectBoardApi],
    ];
  throw new AppError(
    ErrorCode.ValidationError,
    `tracker.provider="${provider}" は未実装です（現在サポート: github）。GitHub へのフォールバックは行いません。`,
  );
}

/**
 * Composition Root: sole file binding interfaces (`DI_TYPES`) to `@injectable()` concrete implementations.
 * 共通バインド。IGitWorkspace / IGitPublisher / PatchVerificationLogic は含まない。
 */
export function buildBaseContainer(
  env: NodeJS.ProcessEnv = process.env,
  trackerProvider: TrackerProvider = resolveTrackerProvider(env),
): Container {
  const trackerBindings = resolveTrackerBindings(trackerProvider);
  const container = new Container();
  let http: GitHubHttpClient | null = null;
  const getHttp = (): GitHubHttpClient =>
    (http ??= new GitHubHttpClient(
      (
        env.DISPATCH_TOKEN ||
        env.INSTALLATION_TOKEN ||
        env.GH_TOKEN ||
        env.PROJECT_PAT ||
        ""
      ).trim(),
      {
        baseUrl:
          (env.GH_API_URL || env.GITHUB_API_URL || "").trim() || undefined,
        logger: container.get<ILogger>(DI_TYPES.Logger),
      },
    ));
  container.bind<NodeJS.ProcessEnv>(DI_TYPES.ProcessEnv).toConstantValue(env);
  container
    .bind<ILogger>(DI_TYPES.Logger)
    .toDynamicValue(() => new Logger(parseLogLevel(env.LOG_LEVEL)))
    .inSingletonScope();
  container
    .bind<IRunContext>(DI_TYPES.RunContext)
    .toConstantValue(new RunContext(env));
  container
    .bind<string>(DI_TYPES.ActionOutputPath)
    .toConstantValue(env.GITHUB_OUTPUT ?? "");
  container
    .bind<ITemplateRenderer>(DI_TYPES.TemplateRenderer)
    .toDynamicValue(
      (ctx) =>
        new TemplateRenderer({
          logger: ctx.container.get<ILogger>(DI_TYPES.Logger),
        }),
    )
    .inSingletonScope();
  container
    .bind<IShellExecutor>(DI_TYPES.ShellExecutor)
    .toDynamicValue(
      (ctx) =>
        new ShellExecutor({
          logger: ctx.container.get<ILogger>(DI_TYPES.Logger),
        }),
    )
    .inSingletonScope();
  container
    .bind<ClaudeCliSetupFn>(DI_TYPES.ClaudeCliSetup)
    .toDynamicValue((ctx) =>
      createClaudeCliSetup(
        ctx.container.get<ICacheLogic>(DI_TYPES.CacheLogic),
        ctx.container.get<IShellExecutor>(DI_TYPES.ShellExecutor),
        env,
      ),
    )
    .inSingletonScope();
  container.bind<IGitHubHttpClient>(DI_TYPES.GitHubHttpClient).toConstantValue({
    rest: (p, i) => getHttp().rest(p, i),
    restText: (p, i) => getHttp().restText(p, i),
    graphql: (q, v, h) => getHttp().graphql(q, v, h),
  });
  for (const [token, impl] of [
    [DI_TYPES.BranchLogic, BranchLogic],
    [DI_TYPES.CostDashboardLogic, CostDashboardLogic],
    [DI_TYPES.CostDashboardRenderLogic, CostDashboardRenderLogic],
    [DI_TYPES.ReadmeTranslationLogic, ReadmeTranslationLogic],
    [DI_TYPES.CacheLogic, CacheLogic],
    [DI_TYPES.TokenScopeLogic, TokenScopeLogic],
    [DI_TYPES.EngineOriginLogic, EngineOriginLogic],
    [DI_TYPES.WorkflowPinLogic, WorkflowPinLogic],
    [DI_TYPES.ConfigLogic, ConfigLogic],
    [DI_TYPES.DiffGuardrailLogic, DiffGuardrailLogic],
    [DI_TYPES.ExecutionProfileLogic, ExecutionProfileLogic],
    [DI_TYPES.FileBundleLogic, FileBundleLogic],
    [DI_TYPES.KanbanLogic, KanbanLogic],
    [DI_TYPES.EvaluateGateThinkResultLogic, EvaluateGateThinkResultLogic],
    [DI_TYPES.RiskLogic, RiskLogic],
    [DI_TYPES.StateTransitionLogic, StateTransitionLogic],
    [DI_TYPES.HierarchyTermLogic, HierarchyTermLogic],
    [DI_TYPES.DiscoveryLogic, DiscoveryLogic],
    [DI_TYPES.RevisionLogic, RevisionLogic],
    [DI_TYPES.ReleasePromotionLogic, ReleasePromotionLogic],
    [DI_TYPES.ProtectedPathLogic, ProtectedPathLogic],
    [DI_TYPES.BranchNamingLogic, BranchNamingLogic],
    [DI_TYPES.DecompositionLogic, DecompositionLogic],
    [DI_TYPES.SyncLogic, SyncLogic],
    [DI_TYPES.ParentAggregationLogic, ParentAggregationLogic],
    [DI_TYPES.ParentSplitLogic, ParentSplitLogic],
    [DI_TYPES.VersionLogic, VersionLogic],
    [DI_TYPES.OidcAuthProvider, OidcAuthProviderImpl],
    [DI_TYPES.ClaudeRepository, ClaudeRepositoryImpl],
    ...trackerBindings,
    [DI_TYPES.ClientPullRequestApi, GitHubPullRequestApi],
    [DI_TYPES.ClientCheckRunApi, GitHubCheckRunApi],
    [DI_TYPES.ClientWorkflowDispatchApi, GitHubWorkflowDispatchApi],
    [DI_TYPES.ClientRepositoryFileApi, GitHubRepositoryFileApi],
    [DI_TYPES.ClientRunContext, GitHubActionsRunContext],
    [DI_TYPES.KanbanPresenter, KanbanPresenter],
    [DI_TYPES.IssuePresenter, IssuePresenter],
    [DI_TYPES.PullRequestPresenter, PullRequestPresenter],
    [DI_TYPES.ActionOutputPresenter, ActionOutputPresenter],
    [DI_TYPES.CrossRepoDispatchPresenter, CrossRepoDispatchPresenter],
    [DI_TYPES.AdvanceParentProjectHandler, AdvanceParentProjectHandler],
    [DI_TYPES.SyncKanbanHandler, SyncKanbanHandler],
    [DI_TYPES.ResolveCacheHandler, ResolveCacheHandler],
    [DI_TYPES.TokenScopeHandler, TokenScopeHandler],
    [DI_TYPES.DecomposeProjectHandler, DecomposeProjectHandler],
    [DI_TYPES.WriteSpecHandler, WriteSpecHandler],
    [DI_TYPES.DeployAndDiscoverHandler, DeployAndDiscoverHandler],
    [DI_TYPES.TranslateReadmeHandler, TranslateReadmeHandler],
    [DI_TYPES.TrustPolicy, TrustPolicy],
    [DI_TYPES.ThinkPatchArtifactReader, ThinkPatchArtifactReader],
    [DI_TYPES.RouterConfigSource, RouterConfigSource],
    [DI_TYPES.IssueContextResolver, IssueContextResolver],
    [DI_TYPES.ParentProjectContextLoader, ParentProjectContextLoader],
    [DI_TYPES.ResolveCacheContextLoader, ResolveCacheContextLoader],
    [DI_TYPES.TokenScopeContextLoader, TokenScopeContextLoader],
    [DI_TYPES.SyncKanbanContextLoader, SyncKanbanContextLoader],
    [DI_TYPES.EvaluateGateContextLoader, EvaluateGateContextLoader],
    [DI_TYPES.EvaluateGateBundleLoader, EvaluateGateBundleLoader],
    [DI_TYPES.WriteSpecContextLoader, WriteSpecContextLoader],
    [DI_TYPES.ImplementContextLoader, ImplementContextLoader],
    [DI_TYPES.RevisePrBundleLoader, RevisePrBundleLoader],
    [DI_TYPES.PromoteReleaseBundleLoader, PromoteReleaseBundleLoader],
    [DI_TYPES.PromoteReleaseContextLoader, PromoteReleaseContextLoader],
    [DI_TYPES.RevisePrContextLoader, RevisePrContextLoader],
    [DI_TYPES.ImplementBundleLoader, ImplementBundleLoader],
    [DI_TYPES.DecomposeProjectContextLoader, DecomposeProjectContextLoader],
    [DI_TYPES.AutoMergeGate3ContextLoader, AutoMergeGate3ContextLoader],
    [DI_TYPES.DeployAndDiscoverContextLoader, DeployAndDiscoverContextLoader],
    [DI_TYPES.AcceptanceContextLoader, AcceptanceContextLoader],
    [DI_TYPES.PrBundleLoader, PrBundleLoader],
    [DI_TYPES.WorkflowContextLoader, WorkflowContextLoader],
  ] as const)
    container
      .bind(token)
      .to(impl as never)
      .inSingletonScope();
  // PR 専用ラベル契約はコードリポジトリ(GitHub)固定で、tracker.provider の切替対象外。
  container
    .bind(DI_TYPES.ClientPullRequestLabelApi)
    .to(GitHubPullRequestLabelApi as never)
    .inSingletonScope();
  container
    .bind<readonly WorkflowStageName[]>(DI_TYPES.RouterRequiredStages)
    .toConstantValue(BASE_ROUTER_STAGES);
  const getIfBound = <T>(
    c: Pick<Container, "isBound" | "get">,
    token: symbol,
  ): T => (c.isBound(token) ? c.get<T>(token) : undefined) as T;
  container
    .bind<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
    .toDynamicValue((ctx) => {
      const c = ctx.container;
      return new WorkflowRouter(
        c.get(DI_TYPES.WorkflowContextLoader),
        c.get(DI_TYPES.SyncKanbanHandler),
        c.get(DI_TYPES.ResolveCacheHandler),
        c.get(DI_TYPES.DecomposeProjectHandler),
        c.get(DI_TYPES.WriteSpecHandler),
        getIfBound(c, DI_TYPES.ImplementHandler),
        getIfBound(c, DI_TYPES.EvaluateGateHandler),
        getIfBound(c, DI_TYPES.RevisePrHandler),
        getIfBound(c, DI_TYPES.PromoteReleaseHandler),
        getIfBound(c, DI_TYPES.AutoMergeGate3Handler),
        c.get(DI_TYPES.DeployAndDiscoverHandler),
        c.get(DI_TYPES.ActionOutputPresenter),
        c.isBound(DI_TYPES.GitWorkspace)
          ? c.get(DI_TYPES.GitWorkspace)
          : undefined,
        c.get(DI_TYPES.AdvanceParentProjectHandler),
        c.get(DI_TYPES.ProcessEnv),
        getIfBound(c, DI_TYPES.ImplementDecideHandler),
        getIfBound(c, DI_TYPES.ReviseDecideHandler),
        c.get(DI_TYPES.TokenScopeHandler),
        c.get(DI_TYPES.RouterRequiredStages),
      );
    })
    .inSingletonScope();
  return container;
}

const bindSingletons = (
  container: Container,
  pairs: ReadonlyArray<readonly [symbol, unknown]>,
): Container => {
  for (const [token, impl] of pairs)
    container
      .bind(token)
      .to(impl as never)
      .inSingletonScope();
  return container;
};

const BASE_ROUTER_STAGES: readonly WorkflowStageName[] = [
  "sync-kanban",
  "resolve-cache",
  "resolve-token-scope",
  "verify-app-repos",
  "resolve-dispatch-scope",
  "dispatch-cross-parent",
  "resolve-lock",
  "advance-parent",
  "decompose-project",
  "split-parent-project",
  "write-spec",
  "deploy-and-discover",
];

/** Decide 用: レイヤー 3（ディシジョンモデル）専用隔離コンテナ。IGitPublisher / IGitWorkspace / PatchVerificationLogic は登録しない（外部書き込み不可）。 */
export function buildDecideContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  const container = bindSingletons(buildBaseContainer(env), [
    [DI_TYPES.ImplementDecideHandler, ImplementDecideHandler],
    [DI_TYPES.ReviseDecideHandler, ReviseDecideHandler],
  ]);
  container
    .rebind<readonly WorkflowStageName[]>(DI_TYPES.RouterRequiredStages)
    .toConstantValue([...BASE_ROUTER_STAGES, ...DECIDE_STAGES]);
  return container;
}

/** Think 用: 読み取り専用の IGitWorkspace のみ。IGitPublisher は登録しない（push 不可）。 */
export function buildThinkContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  const container = bindSingletons(buildDecideContainer(env), [
    [DI_TYPES.GitWorkspace, GitWorkspace],
    [DI_TYPES.WorkspaceFileReader, WorkspaceFileReader],
    [DI_TYPES.ImplementThinkHandler, ImplementThinkHandler],
    [DI_TYPES.EvaluateGateHandler, EvaluateGateHandler],
    [DI_TYPES.ImplementHandler, ImplementHandler],
    [DI_TYPES.RevisePrHandler, RevisePrHandler],
    [DI_TYPES.RevisePrThinkHandler, RevisePrThinkHandler],
    [DI_TYPES.RevisePrApplySupport, RevisePrApplySupport],
    [DI_TYPES.PromoteReleaseSupport, PromoteReleaseSupport],
    [DI_TYPES.PromoteReleaseEffects, PromoteReleaseEffects],
    [DI_TYPES.PromoteReleasePrepareHandler, PromoteReleasePrepareHandler],
    [DI_TYPES.PromoteReleaseThinkHandler, PromoteReleaseThinkHandler],
    [DI_TYPES.PromoteReleaseHandler, PromoteReleaseHandler],
    [DI_TYPES.AutoMergeGate3Handler, AutoMergeGate3Handler],
  ]);
  container
    .rebind<readonly WorkflowStageName[]>(DI_TYPES.RouterRequiredStages)
    .toConstantValue(WORKFLOW_STAGES);
  container
    .rebind<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
    .to(WorkflowRouter)
    .inSingletonScope();
  return container;
}

/** Apply 用: Think の構成に IGitPublisher と PatchVerificationLogic を追加する。 */
export function buildApplyContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  return bindSingletons(buildThinkContainer(env), [
    [DI_TYPES.GitPublisher, GitPublisher],
    [DI_TYPES.PatchVerificationLogic, PatchVerificationLogic],
    [DI_TYPES.ImplementApplySupport, ImplementApplySupport],
    [DI_TYPES.ImplementApplyHandler, ImplementApplyHandler],
    [DI_TYPES.PromoteReleaseApplyHandler, PromoteReleaseApplyHandler],
  ]);
}

/** 全バインド統合コンテナ（1 ジョブ構成の全バインド）。 */
export function buildFullContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  return buildApplyContainer(env);
}

/** 互換用: 従来の 1 ジョブ構成（Think + Apply の全バインド）。 */
export function buildLegacyContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  return buildFullContainer(env);
}

/** 既存呼び出し互換: 統合コンテナを返す。 */
export function createContainer(
  env: NodeJS.ProcessEnv = process.env,
): Container {
  return buildLegacyContainer(env);
}

export type RunWorkflowStageOptions = {
  env?: NodeJS.ProcessEnv;
  container?: Container;
  logError?: (message: string) => void;
  exitFn?: (code: number) => void;
};

/** README 差分翻訳ステージ（Router を経由しない単独ステージ）の名前。 */
export const TRANSLATE_README_STAGE = "translate-readme";

/** Decide ステージ（buildDecideContainer で隔離実行される WorkflowRouter ステージ）の名前一覧。 */
export const DECIDE_STAGES = ["implement-decide", "revise-pr-decide"] as const;
export type DecideStageName = (typeof DECIDE_STAGES)[number];

/** 親 Project 統合の進行ステージ名。 */
export const ADVANCE_PARENT_STAGE = "advance-parent";
/** lockKey と受付判定 outcome を Read-Only で返すステージ名。 */
export const RESOLVE_LOCK_STAGE = "resolve-lock";

/** review-gate の think / apply 分割ステージ名（router 配線は別途）。 */
export const EVALUATE_GATE_STAGES = [
  "evaluate-gate-think",
  "evaluate-gate-apply",
] as const;
export type EvaluateGateStageName = (typeof EVALUATE_GATE_STAGES)[number];

export type ComposedStageName =
  | WorkflowStageName
  | EvaluateGateStageName
  | typeof TRANSLATE_README_STAGE
  | DecideStageName;

/** 環境変数（`TRANSLATE_README_BEFORE` / `TRANSLATE_README_SHA` 等）から翻訳ステージの入力を組み立てる。 */
function loadTranslateReadmeContext(
  container: Container,
  env: NodeJS.ProcessEnv,
): TranslateReadmeContextDto {
  const configLogic = container.get<IConfigLogic>(DI_TYPES.ConfigLogic);
  const p =
    env.STAGE_CONFIG_PATH ||
    (CONFIG_PATH_CANDIDATES.find((c) => existsSync(c)) ??
      CONFIG_PATH_CANDIDATES[0]);
  const config = configLogic.normalizeConfig(
    existsSync(p)
      ? configLogic.parseConfigJson(readFileSync(p, "utf8"), p)
      : {},
  );
  return {
    config,
    beforeSha: CommitSha.of((env.TRANSLATE_README_BEFORE ?? "").trim()),
    headSha: CommitSha.of((env.TRANSLATE_README_SHA ?? "").trim()),
    readmePath: new TextVo(env.TRANSLATE_README_PATH?.trim() || "README.md"),
    englishReadmePath: new TextVo(
      env.TRANSLATE_README_EN_PATH?.trim() || "README.en.md",
    ),
  };
}

/**
 * Composition Root entrypoint for executing a named workflow stage.
 * Resolves `IWorkflowRouter` from the DI container, dispatches `stage`,
 * and logs + exits with status `1` on failure.
 */
export async function runWorkflowStage(
  stage: ComposedStageName,
  options: RunWorkflowStageOptions = {},
): Promise<LogicResult<unknown>> {
  const env = options.env ?? process.env;
  const isDecideStage =
    stage === "implement-decide" || stage === "revise-pr-decide";
  const isThinkStage =
    stage === "implement-think" ||
    stage === "revise-pr-think" ||
    stage === "promote-release-think" ||
    stage === "evaluate-gate-think";
  const isApplyStage =
    stage === "implement-apply" ||
    stage === "revise-pr-apply" ||
    stage === "evaluate-gate-apply";
  const container =
    options.container ??
    (isDecideStage
      ? buildDecideContainer(env)
      : isThinkStage
        ? buildThinkContainer(env)
        : isApplyStage
          ? buildApplyContainer(env)
          : createContainer(env));
  if (
    options.container &&
    options.env &&
    container.isBound(DI_TYPES.ProcessEnv)
  ) {
    container
      .rebind<NodeJS.ProcessEnv>(DI_TYPES.ProcessEnv)
      .toConstantValue(options.env);
    if (container.isBound(DI_TYPES.RunContext)) {
      container
        .rebind<IRunContext>(DI_TYPES.RunContext)
        .toConstantValue(new RunContext(options.env));
    }
  }
  const res =
    stage === TRANSLATE_README_STAGE
      ? await container
          .get<ITranslateReadmeHandler>(DI_TYPES.TranslateReadmeHandler)
          .handle(loadTranslateReadmeContext(container, env))
      : await container
          .get<IWorkflowRouter>(DI_TYPES.WorkflowRouter)
          .run(stage);
  if (!res.success) {
    const msg = res.message ?? res.code;
    const formatted = msg.startsWith("::error::") ? msg : `[${stage}] ${msg}`;
    if (options.logError) {
      options.logError(formatted);
    } else {
      const logger =
        options.container && container.isBound(DI_TYPES.Logger)
          ? container.get<ILogger>(DI_TYPES.Logger)
          : new Logger(parseLogLevel(env.LOG_LEVEL), {
              writer: (line) => process.stderr.write(`${line}\n`),
            });
      logger.error(formatted, {
        errorInfo: { code: res.code, message: msg },
      });
    }
    (options.exitFn ?? process.exit)(1);
  }
  return res;
}
