import type { RevisePrContextDto } from "../../core/entities/dto/index.ts";
import type { IShellExecutor } from "../../core/entities/utility/index.ts";
import type { IClientBoardApi } from "../../src/client/interfaces/IClientBoardApi.ts";
import type { IClientCheckRunApi } from "../../src/client/interfaces/IClientCheckRunApi.ts";
import type { IClientIssueApi } from "../../src/client/interfaces/IClientIssueApi.ts";
import type { IClientLabelApi } from "../../src/client/interfaces/IClientLabelApi.ts";
import type { IClientPullRequestApi } from "../../src/client/interfaces/IClientPullRequestApi.ts";
import type { IClientRunContext } from "../../src/client/interfaces/IClientRunContext.ts";
import { PromoteReleaseApplyHandler } from "../../src/handler/implement/PromoteReleaseApplyHandler.ts";
import { PromoteReleaseEffects } from "../../src/handler/implement/PromoteReleaseEffects.ts";
import { PromoteReleaseHandler } from "../../src/handler/implement/PromoteReleaseHandler.ts";
import { PromoteReleasePrepareHandler } from "../../src/handler/implement/PromoteReleasePrepareHandler.ts";
import { PromoteReleaseSupport } from "../../src/handler/implement/PromoteReleaseSupport.ts";
import { PromoteReleaseThinkHandler } from "../../src/handler/implement/PromoteReleaseThinkHandler.ts";
import { RevisePrApplySupport } from "../../src/handler/implement/RevisePrApplySupport.ts";
import { RevisePrHandler } from "../../src/handler/implement/RevisePrHandler.ts";
import { RevisePrThinkHandler } from "../../src/handler/implement/RevisePrThinkHandler.ts";
import type { IAdvanceParentProjectHandler } from "../../src/handler/interfaces/IAdvanceParentProjectHandler.ts";
import type {
  AutoMergeGate3ContextDto,
  IAutoMergeGate3Handler,
} from "../../src/handler/interfaces/IAutoMergeGate3Handler.ts";
import type {
  DecomposeProjectContextDto,
  IDecomposeProjectHandler,
} from "../../src/handler/interfaces/IDecomposeProjectHandler.ts";
import type {
  DeployAndDiscoverContextDto,
  IDeployAndDiscoverHandler,
} from "../../src/handler/interfaces/IDeployAndDiscoverHandler.ts";
import type {
  EvaluateGateReloadableContext,
  IEvaluateGateHandler,
} from "../../src/handler/interfaces/IEvaluateGateHandler.ts";
import type { IImplementDecideHandler } from "../../src/handler/interfaces/IImplementDecideHandler.ts";
import type {
  IImplementApplyHandler,
  IImplementHandler,
  ImplementContextDto,
} from "../../src/handler/interfaces/IImplementHandler.ts";
import type {
  IPromoteReleaseHandler,
  PromoteReleaseContextDto,
  PromoteReleaseReloadableContext,
} from "../../src/handler/interfaces/IPromoteReleaseHandler.ts";
import type { IPromoteReleaseSupport } from "../../src/handler/interfaces/IPromoteReleaseSupport.ts";
import type { IResolveCacheHandler } from "../../src/handler/interfaces/IResolveCacheHandler.ts";
import type { IReviseDecideHandler } from "../../src/handler/interfaces/IReviseDecideHandler.ts";
import type {
  IRevisePrHandler,
  RevisePrReloadableContext,
} from "../../src/handler/interfaces/IRevisePrHandler.ts";
import type {
  ISyncKanbanHandler,
  SyncKanbanContextDto,
} from "../../src/handler/interfaces/ISyncKanbanHandler.ts";
import type { ITokenScopeHandler } from "../../src/handler/interfaces/ITokenScopeHandler.ts";
import type {
  IWriteSpecHandler,
  WriteSpecContextDto,
} from "../../src/handler/interfaces/IWriteSpecHandler.ts";
import type { IBranchLogic } from "../../src/logic/interfaces/IBranchLogic.ts";
import type { IBranchNamingLogic } from "../../src/logic/interfaces/IBranchNamingLogic.ts";
import type { IConfigLogic } from "../../src/logic/interfaces/IConfigLogic.ts";
import type { IDecompositionLogic } from "../../src/logic/interfaces/IDecompositionLogic.ts";
import type { IDiffGuardrailLogic } from "../../src/logic/interfaces/IDiffGuardrailLogic.ts";
import type { IDiscoveryLogic } from "../../src/logic/interfaces/IDiscoveryLogic.ts";
import type { IExecutionProfileLogic } from "../../src/logic/interfaces/IExecutionProfileLogic.ts";
import type { IKanbanLogic } from "../../src/logic/interfaces/IKanbanLogic.ts";
import type { IParentAggregationLogic } from "../../src/logic/interfaces/IParentAggregationLogic.ts";
import type { IParentSplitLogic } from "../../src/logic/interfaces/IParentSplitLogic.ts";
import type { IPatchVerificationLogic } from "../../src/logic/interfaces/IPatchVerificationLogic.ts";
import type { IProtectedPathLogic } from "../../src/logic/interfaces/IProtectedPathLogic.ts";
import type { IReleasePromotionLogic } from "../../src/logic/interfaces/IReleasePromotionLogic.ts";
import type { IRevisionLogic } from "../../src/logic/interfaces/IRevisionLogic.ts";
import type { IRiskLogic } from "../../src/logic/interfaces/IRiskLogic.ts";
import type { IStateTransitionLogic } from "../../src/logic/interfaces/IStateTransitionLogic.ts";
import type { ISyncLogic } from "../../src/logic/interfaces/ISyncLogic.ts";
import type { IVersionLogic } from "../../src/logic/interfaces/IVersionLogic.ts";
import type { IActionOutputPresenter } from "../../src/presenter/interfaces/IActionOutputPresenter.ts";
import type { ICrossRepoDispatchPresenter } from "../../src/presenter/interfaces/ICrossRepoDispatchPresenter.ts";
import type { IIssuePresenter } from "../../src/presenter/interfaces/IIssuePresenter.ts";
import type { IKanbanPresenter } from "../../src/presenter/interfaces/IKanbanPresenter.ts";
import type { IPullRequestPresenter } from "../../src/presenter/interfaces/IPullRequestPresenter.ts";
import type { IClaudeRepository } from "../../src/repository/interfaces/IClaudeRepository.ts";
import type { IOidcAuthProvider } from "../../src/repository/interfaces/IOidcAuthProvider.ts";
import type { IEvaluateGateBundleLoader } from "../../src/router/interfaces/IEvaluateGateBundleLoader.ts";
import type { IStageBundleLoader } from "../../src/router/interfaces/IStageBundleLoader.ts";
import type { IWorkflowContextLoader } from "../../src/router/interfaces/IWorkflowContextLoader.ts";
import type { IWorkflowRouter } from "../../src/router/interfaces/IWorkflowRouter.ts";
import type { IParentProjectContextLoader } from "../../src/router/interfaces/shared/IParentProjectContextLoader.ts";
import type { IGitPublisher } from "../../src/workspace/interfaces/IGitPublisher.ts";
import type { IGitWorkspace } from "../../src/workspace/interfaces/IGitWorkspace.ts";
import type { IWorkspaceFileReader } from "../../src/workspace/interfaces/IWorkspaceFileReader.ts";

/** 未上書きのモックメソッドが呼ばれたときに即座に失敗させる共通エラー生成。 */
export function unimplementedMockMethod(
  interfaceName: string,
  methodName: string,
): never {
  throw new Error(
    `Unexpected call to unmocked method ${interfaceName}.${methodName}()`,
  );
}

const unmockedSync =
  (iface: string, method: string) =>
  (..._args: readonly unknown[]): never =>
    unimplementedMockMethod(iface, method);

const unmockedAsync =
  (iface: string, method: string) =>
  async (..._args: readonly unknown[]): Promise<never> =>
    unimplementedMockMethod(iface, method);

/**
 * 大規模 interface 向けの汎用厳格モック。
 * 上書きされていないプロパティ関数が呼ばれた場合、`unimplementedMockMethod` を投げる。
 */
export function createStrictMock<T extends object>(
  interfaceName: string,
  overrides: Partial<T> = {},
): T {
  return new Proxy(overrides as T, {
    get(target, prop, receiver) {
      if (prop === "then" || typeof prop === "symbol") {
        return Reflect.get(target, prop, receiver);
      }
      if (prop in target) {
        const value = Reflect.get(target, prop, receiver);
        if (value !== undefined) return value;
      }
      return (..._args: readonly unknown[]): never =>
        unimplementedMockMethod(interfaceName, String(prop));
    },
  });
}

// ============================================================================
// Client Layer Mocks
// ============================================================================

export function createMockClientRunContext(
  overrides: Partial<IClientRunContext> = {},
): IClientRunContext {
  return {
    readEventPayload: () => null,
    repository: unmockedSync("IClientRunContext", "repository"),
    runUrl: unmockedSync("IClientRunContext", "runUrl"),
    outputFilePath: () => null,
    stepSummaryFilePath: () => null,
    resolveDefaultBranch: unmockedAsync(
      "IClientRunContext",
      "resolveDefaultBranch",
    ),
    ...overrides,
  };
}

export function createMockClientBoardApi(
  overrides: Partial<IClientBoardApi> = {},
): IClientBoardApi {
  return {
    resolveBoard: unmockedAsync("IClientBoardApi", "resolveBoard"),
    findItemId: unmockedAsync("IClientBoardApi", "findItemId"),
    addItem: unmockedAsync("IClientBoardApi", "addItem"),
    updateSingleSelectField: unmockedAsync(
      "IClientBoardApi",
      "updateSingleSelectField",
    ),
    ensureSingleSelectOption: unmockedAsync(
      "IClientBoardApi",
      "ensureSingleSelectOption",
    ),
    ...overrides,
  };
}

export function createMockClientIssueApi(
  overrides: Partial<IClientIssueApi> = {},
): IClientIssueApi {
  return {
    getIssue: unmockedAsync("IClientIssueApi", "getIssue"),
    getHierarchy: unmockedAsync("IClientIssueApi", "getHierarchy"),
    listEvents: unmockedAsync("IClientIssueApi", "listEvents"),
    listComments: unmockedAsync("IClientIssueApi", "listComments"),
    listByLabels: unmockedAsync("IClientIssueApi", "listByLabels"),
    createComment: unmockedAsync("IClientIssueApi", "createComment"),
    updateBody: unmockedAsync("IClientIssueApi", "updateBody"),
    close: unmockedAsync("IClientIssueApi", "close"),
    create: unmockedAsync("IClientIssueApi", "create"),
    linkSubIssue: unmockedAsync("IClientIssueApi", "linkSubIssue"),
    getCollaboratorPermission: unmockedAsync(
      "IClientIssueApi",
      "getCollaboratorPermission",
    ),
    ...overrides,
  };
}

export function createMockClientLabelApi(
  overrides: Partial<IClientLabelApi> = {},
): IClientLabelApi {
  return {
    ensureLabel: unmockedAsync("IClientLabelApi", "ensureLabel"),
    addLabels: unmockedAsync("IClientLabelApi", "addLabels"),
    setLabels: unmockedAsync("IClientLabelApi", "setLabels"),
    removeLabel: unmockedAsync("IClientLabelApi", "removeLabel"),
    listLabels: unmockedAsync("IClientLabelApi", "listLabels"),
    ...overrides,
  };
}

export function createMockClientCheckRunApi(
  overrides: Partial<IClientCheckRunApi> = {},
): IClientCheckRunApi {
  return {
    listForRef: unmockedAsync("IClientCheckRunApi", "listForRef"),
    create: unmockedAsync("IClientCheckRunApi", "create"),
    ...overrides,
  };
}

export function createMockClientPullRequestApi(
  overrides: Partial<IClientPullRequestApi> = {},
): IClientPullRequestApi {
  return {
    branchExists: unmockedAsync("IClientPullRequestApi", "branchExists"),
    createBranchFromBase: unmockedAsync(
      "IClientPullRequestApi",
      "createBranchFromBase",
    ),
    listTags: unmockedAsync("IClientPullRequestApi", "listTags"),
    findOpenByHead: unmockedAsync("IClientPullRequestApi", "findOpenByHead"),
    get: unmockedAsync("IClientPullRequestApi", "get"),
    listReviews: unmockedAsync("IClientPullRequestApi", "listReviews"),
    listReviewComments: unmockedAsync(
      "IClientPullRequestApi",
      "listReviewComments",
    ),
    listComments: unmockedAsync("IClientPullRequestApi", "listComments"),
    // Safe direction: null (no App identity configured -> bot comments are not blindly trusted as self)
    getSelfAppIdentity: () => null,
    createComment: unmockedAsync("IClientPullRequestApi", "createComment"),
    create: unmockedAsync("IClientPullRequestApi", "create"),
    update: unmockedAsync("IClientPullRequestApi", "update"),
    convertToDraft: unmockedAsync("IClientPullRequestApi", "convertToDraft"),
    requestReviewers: unmockedAsync(
      "IClientPullRequestApi",
      "requestReviewers",
    ),
    replyToReviewComment: unmockedAsync(
      "IClientPullRequestApi",
      "replyToReviewComment",
    ),
    listChangedFiles: unmockedAsync(
      "IClientPullRequestApi",
      "listChangedFiles",
    ),
    isHeadCiSucceeded: unmockedAsync(
      "IClientPullRequestApi",
      "isHeadCiSucceeded",
    ),
    waitForHeadCiSucceeded: unmockedAsync(
      "IClientPullRequestApi",
      "waitForHeadCiSucceeded",
    ),
    waitForHeadCiState: unmockedAsync(
      "IClientPullRequestApi",
      "waitForHeadCiState",
    ),
    listFailedCheckRuns: unmockedAsync(
      "IClientPullRequestApi",
      "listFailedCheckRuns",
    ),
    countUnresolvedReviewThreads: unmockedAsync(
      "IClientPullRequestApi",
      "countUnresolvedReviewThreads",
    ),
    getCollaboratorPermission: unmockedAsync(
      "IClientPullRequestApi",
      "getCollaboratorPermission",
    ),
    squashMerge: unmockedAsync("IClientPullRequestApi", "squashMerge"),
    ...overrides,
  };
}

// ============================================================================
// Workspace Layer Mocks
// ============================================================================

export function createMockGitWorkspace(
  overrides: Partial<IGitWorkspace> = {},
): IGitWorkspace {
  return {
    checkoutBranch: unmockedSync("IGitWorkspace", "checkoutBranch"),
    diffAgainst: unmockedSync("IGitWorkspace", "diffAgainst"),
    changedFiles: unmockedSync("IGitWorkspace", "changedFiles"),
    listChangedAndWorkingTreeFiles: (base, opts) =>
      overrides.changedFiles ? overrides.changedFiles(base, opts) : [],
    fetchBase: unmockedSync("IGitWorkspace", "fetchBase"),
    diffWorkingTreeAgainst: unmockedSync(
      "IGitWorkspace",
      "diffWorkingTreeAgainst",
    ),
    diffLastCommit: unmockedSync("IGitWorkspace", "diffLastCommit"),
    changedFilesInLastCommit: unmockedSync(
      "IGitWorkspace",
      "changedFilesInLastCommit",
    ),
    numstatAgainst: unmockedSync("IGitWorkspace", "numstatAgainst"),
    conflictedFiles: unmockedSync("IGitWorkspace", "conflictedFiles"),
    hasUncommittedChanges: unmockedSync(
      "IGitWorkspace",
      "hasUncommittedChanges",
    ),
    headSha: unmockedSync("IGitWorkspace", "headSha"),
    checkoutCommit: unmockedSync("IGitWorkspace", "checkoutCommit"),
    remoteBranchSha: unmockedSync("IGitWorkspace", "remoteBranchSha"),
    exportPatch: unmockedSync("IGitWorkspace", "exportPatch"),
    ...overrides,
  };
}

export function createMockGitPublisher(
  overrides: Partial<IGitPublisher> = {},
): IGitPublisher {
  return {
    applyVerified: unmockedSync("IGitPublisher", "applyVerified"),
    push: unmockedSync("IGitPublisher", "push"),
    rebaseOnto: unmockedSync("IGitPublisher", "rebaseOnto"),
    ...overrides,
  };
}

export function createMockWorkspaceFileReader(
  overrides: Partial<IWorkspaceFileReader> = {},
): IWorkspaceFileReader {
  return {
    readSafeTextFiles: unmockedSync(
      "IWorkspaceFileReader",
      "readSafeTextFiles",
    ),
    ...overrides,
  };
}

// ============================================================================
// Logic & Repository Layer Mocks
// ============================================================================

export function createMockPatchVerificationLogic(
  overrides: Partial<IPatchVerificationLogic> = {},
): IPatchVerificationLogic {
  return {
    extractPaths: unmockedSync("IPatchVerificationLogic", "extractPaths"),
    // Safe direction: fail-closed (throws if unmocked so verification/push never silently passes)
    isExecutionDefinitionPath: unmockedSync(
      "IPatchVerificationLogic",
      "isExecutionDefinitionPath",
    ),
    detectAddedLineSecrets: unmockedSync(
      "IPatchVerificationLogic",
      "detectAddedLineSecrets",
    ),
    verify: unmockedSync("IPatchVerificationLogic", "verify"),
    ...overrides,
  };
}

export function createMockStateTransitionLogic(
  overrides: Partial<IStateTransitionLogic> = {},
): IStateTransitionLogic {
  return {
    getRulesForStage: unmockedSync("IStateTransitionLogic", "getRulesForStage"),
    resolveRule: unmockedSync("IStateTransitionLogic", "resolveRule"),
    resolveTargetStatus: unmockedSync(
      "IStateTransitionLogic",
      "resolveTargetStatus",
    ),
    resolveFailureStatus: unmockedSync(
      "IStateTransitionLogic",
      "resolveFailureStatus",
    ),
    resolveInProgressStatus: unmockedSync(
      "IStateTransitionLogic",
      "resolveInProgressStatus",
    ),
    isAllowedFromStatus: unmockedSync(
      "IStateTransitionLogic",
      "isAllowedFromStatus",
    ),
    resolveLockKey: unmockedSync("IStateTransitionLogic", "resolveLockKey"),
    evaluateTransition: unmockedSync(
      "IStateTransitionLogic",
      "evaluateTransition",
    ),
    assertValidTransition: unmockedSync(
      "IStateTransitionLogic",
      "assertValidTransition",
    ),
    isAcceptanceCriteriaSatisfied: unmockedSync(
      "IStateTransitionLogic",
      "isAcceptanceCriteriaSatisfied",
    ),
    renderReadmeStateDiagramMermaid: unmockedSync(
      "IStateTransitionLogic",
      "renderReadmeStateDiagramMermaid",
    ),
    ...overrides,
  };
}

export function createMockRiskLogic(
  overrides: Partial<IRiskLogic> = {},
): IRiskLogic {
  return {
    mergeRiskLevels: unmockedSync("IRiskLogic", "mergeRiskLevels"),
    resolveRiskElevation: unmockedSync("IRiskLogic", "resolveRiskElevation"),
    evaluateSpecDecision: unmockedSync("IRiskLogic", "evaluateSpecDecision"),
    evaluateImplementDecision: unmockedSync(
      "IRiskLogic",
      "evaluateImplementDecision",
    ),
    normalizeImpact: unmockedSync("IRiskLogic", "normalizeImpact"),
    normalizeSeverity: unmockedSync("IRiskLogic", "normalizeSeverity"),
    deriveMinimumImpact: unmockedSync("IRiskLogic", "deriveMinimumImpact"),
    deriveMinimumSeverity: unmockedSync("IRiskLogic", "deriveMinimumSeverity"),
    maxImpact: unmockedSync("IRiskLogic", "maxImpact"),
    maxSeverity: unmockedSync("IRiskLogic", "maxSeverity"),
    hasLabel: unmockedSync("IRiskLogic", "hasLabel"),
    hasHumanDecisionRequiredLabel: unmockedSync(
      "IRiskLogic",
      "hasHumanDecisionRequiredLabel",
    ),
    isAllowedInMatrix: unmockedSync("IRiskLogic", "isAllowedInMatrix"),
    formatAllowedRiskCells: unmockedSync(
      "IRiskLogic",
      "formatAllowedRiskCells",
    ),
    formatGate1Limit: unmockedSync("IRiskLogic", "formatGate1Limit"),
    formatTestDirs: unmockedSync("IRiskLogic", "formatTestDirs"),
    extractRiskFromLabels: unmockedSync("IRiskLogic", "extractRiskFromLabels"),
    isIssueBodyEmptyOrCommentsOnly: unmockedSync(
      "IRiskLogic",
      "isIssueBodyEmptyOrCommentsOnly",
    ),
    shouldDeferBlankIssueSpec: unmockedSync(
      "IRiskLogic",
      "shouldDeferBlankIssueSpec",
    ),
    evaluateSpecInitialStatus: unmockedSync(
      "IRiskLogic",
      "evaluateSpecInitialStatus",
    ),
    evaluateGate1: unmockedSync("IRiskLogic", "evaluateGate1"),
    evaluateGate2: unmockedSync("IRiskLogic", "evaluateGate2"),
    resolveGate2RiskFloorMetaPaths: unmockedSync(
      "IRiskLogic",
      "resolveGate2RiskFloorMetaPaths",
    ),
    evaluateSpecWriteEligibility: unmockedSync(
      "IRiskLogic",
      "evaluateSpecWriteEligibility",
    ),
    ...overrides,
  };
}

export function createMockDiscoveryLogic(
  overrides: Partial<IDiscoveryLogic> = {},
): IDiscoveryLogic {
  return createStrictMock<IDiscoveryLogic>("IDiscoveryLogic", overrides);
}

export function createMockRevisionLogic(
  overrides: Partial<IRevisionLogic> = {},
): IRevisionLogic {
  return createStrictMock<IRevisionLogic>("IRevisionLogic", overrides);
}

export function createMockReleasePromotionLogic(
  overrides: Partial<IReleasePromotionLogic> = {},
): IReleasePromotionLogic {
  return createStrictMock<IReleasePromotionLogic>(
    "IReleasePromotionLogic",
    overrides,
  );
}

export function createMockProtectedPathLogic(
  overrides: Partial<IProtectedPathLogic> = {},
): IProtectedPathLogic {
  return {
    findProtectedPathChanges: unmockedSync(
      "IProtectedPathLogic",
      "findProtectedPathChanges",
    ),
    ...overrides,
  };
}

export function createMockBranchNamingLogic(
  overrides: Partial<IBranchNamingLogic> = {},
): IBranchNamingLogic {
  return createStrictMock<IBranchNamingLogic>("IBranchNamingLogic", overrides);
}

export function createMockDecompositionLogic(
  overrides: Partial<IDecompositionLogic> = {},
): IDecompositionLogic {
  return createStrictMock<IDecompositionLogic>(
    "IDecompositionLogic",
    overrides,
  );
}

export function createMockSyncLogic(
  overrides: Partial<ISyncLogic> = {},
): ISyncLogic {
  return createStrictMock<ISyncLogic>("ISyncLogic", overrides);
}

export function createMockParentAggregationLogic(
  overrides: Partial<IParentAggregationLogic> = {},
): IParentAggregationLogic {
  return createStrictMock<IParentAggregationLogic>(
    "IParentAggregationLogic",
    overrides,
  );
}

export function createMockParentSplitLogic(
  overrides: Partial<IParentSplitLogic> = {},
): IParentSplitLogic {
  return createStrictMock<IParentSplitLogic>("IParentSplitLogic", overrides);
}

export function createMockClaudeRepository(
  overrides: Partial<IClaudeRepository> = {},
): IClaudeRepository {
  return {
    extractJson: unmockedSync("IClaudeRepository", "extractJson"),
    runJson: unmockedAsync("IClaudeRepository", "runJson"),
    runAgent: unmockedAsync("IClaudeRepository", "runAgent"),
    ...overrides,
  };
}

export function createMockOidcAuthProvider(
  overrides: Partial<IOidcAuthProvider> = {},
): IOidcAuthProvider {
  return {
    resolveAuth: unmockedSync("IOidcAuthProvider", "resolveAuth"),
    hasConfiguredAuth: unmockedSync("IOidcAuthProvider", "hasConfiguredAuth"),
    fetchGitHubOidcToken: unmockedAsync(
      "IOidcAuthProvider",
      "fetchGitHubOidcToken",
    ),
    writeFederationProfile: unmockedSync(
      "IOidcAuthProvider",
      "writeFederationProfile",
    ),
    prepareAuthEnv: unmockedAsync("IOidcAuthProvider", "prepareAuthEnv"),
    ...overrides,
  };
}

// ============================================================================
// Presenter Layer Mocks
// ============================================================================

export function createMockActionOutputPresenter(
  overrides: Partial<IActionOutputPresenter> = {},
): IActionOutputPresenter {
  return {
    formatOutputs: unmockedSync("IActionOutputPresenter", "formatOutputs"),
    writeOutputs: unmockedSync("IActionOutputPresenter", "writeOutputs"),
    writeStepSummary: unmockedSync(
      "IActionOutputPresenter",
      "writeStepSummary",
    ),
    ...overrides,
  };
}

export function createMockCrossRepoDispatchPresenter(
  overrides: Partial<ICrossRepoDispatchPresenter> = {},
): ICrossRepoDispatchPresenter {
  return {
    dispatchParentAdvance: unmockedAsync(
      "ICrossRepoDispatchPresenter",
      "dispatchParentAdvance",
    ),
    listInstallationRepositories: unmockedAsync(
      "ICrossRepoDispatchPresenter",
      "listInstallationRepositories",
    ),
    ...overrides,
  };
}

export function createMockKanbanPresenter(
  overrides: Partial<IKanbanPresenter> = {},
): IKanbanPresenter {
  return {
    ensureLabel: unmockedAsync("IKanbanPresenter", "ensureLabel"),
    syncVersionLabel: unmockedAsync("IKanbanPresenter", "syncVersionLabel"),
    syncIssueLabels: unmockedAsync("IKanbanPresenter", "syncIssueLabels"),
    syncIssueKanban: unmockedAsync("IKanbanPresenter", "syncIssueKanban"),
    ...overrides,
  };
}

export function createMockIssuePresenter(
  overrides: Partial<IIssuePresenter> = {},
): IIssuePresenter {
  return {
    renderSpecBody: unmockedSync("IIssuePresenter", "renderSpecBody"),
    renderReviewGateComment: unmockedSync(
      "IIssuePresenter",
      "renderReviewGateComment",
    ),
    upsertPullRequestSection: unmockedSync(
      "IIssuePresenter",
      "upsertPullRequestSection",
    ),
    upsertChildPullRequestLink: unmockedSync(
      "IIssuePresenter",
      "upsertChildPullRequestLink",
    ),
    linkChildPullRequestToParent: unmockedAsync(
      "IIssuePresenter",
      "linkChildPullRequestToParent",
    ),
    extractUncheckedChecklist: unmockedSync(
      "IIssuePresenter",
      "extractUncheckedChecklist",
    ),
    applyVerifiedChecklist: unmockedSync(
      "IIssuePresenter",
      "applyVerifiedChecklist",
    ),
    formatProjectIntegrationPrLine: unmockedSync(
      "IIssuePresenter",
      "formatProjectIntegrationPrLine",
    ),
    upsertProjectIntegrationPrLine: unmockedSync(
      "IIssuePresenter",
      "upsertProjectIntegrationPrLine",
    ),
    upsertSubIssueProgressLinks: unmockedSync(
      "IIssuePresenter",
      "upsertSubIssueProgressLinks",
    ),
    postComment: unmockedAsync("IIssuePresenter", "postComment"),
    postWaitComment: unmockedAsync("IIssuePresenter", "postWaitComment"),
    removeAiLabel: unmockedAsync("IIssuePresenter", "removeAiLabel"),
    createIssue: unmockedAsync("IIssuePresenter", "createIssue"),
    updateIssueBody: unmockedAsync("IIssuePresenter", "updateIssueBody"),
    closeIssue: unmockedAsync("IIssuePresenter", "closeIssue"),
    addLabels: unmockedAsync("IIssuePresenter", "addLabels"),
    linkSubIssue: unmockedAsync("IIssuePresenter", "linkSubIssue"),
    ...overrides,
  };
}

export function createMockPullRequestPresenter(
  overrides: Partial<IPullRequestPresenter> = {},
): IPullRequestPresenter {
  return {
    renderReleaseCandidatePr: unmockedSync(
      "IPullRequestPresenter",
      "renderReleaseCandidatePr",
    ),
    createOrUpdateReleaseCandidatePr: unmockedAsync(
      "IPullRequestPresenter",
      "createOrUpdateReleaseCandidatePr",
    ),
    syncVersionLabel: unmockedAsync(
      "IPullRequestPresenter",
      "syncVersionLabel",
    ),
    updatePullRequestBase: unmockedAsync(
      "IPullRequestPresenter",
      "updatePullRequestBase",
    ),
    renderTitle: unmockedSync("IPullRequestPresenter", "renderTitle"),
    ensureLinkedIssueReference: unmockedSync(
      "IPullRequestPresenter",
      "ensureLinkedIssueReference",
    ),
    renderIssuePr: unmockedSync("IPullRequestPresenter", "renderIssuePr"),
    renderProjectIntegrationPr: unmockedSync(
      "IPullRequestPresenter",
      "renderProjectIntegrationPr",
    ),
    listTags: unmockedAsync("IPullRequestPresenter", "listTags"),
    remoteBranchExists: unmockedAsync(
      "IPullRequestPresenter",
      "remoteBranchExists",
    ),
    createRemoteBranchFromBase: unmockedAsync(
      "IPullRequestPresenter",
      "createRemoteBranchFromBase",
    ),
    pushBranch: unmockedSync("IPullRequestPresenter", "pushBranch"),
    createOrUpdatePullRequest: unmockedAsync(
      "IPullRequestPresenter",
      "createOrUpdatePullRequest",
    ),
    convertToDraft: unmockedAsync("IPullRequestPresenter", "convertToDraft"),
    removeAiLabel: unmockedAsync("IPullRequestPresenter", "removeAiLabel"),
    upsertBodyNotice: unmockedAsync(
      "IPullRequestPresenter",
      "upsertBodyNotice",
    ),
    requestReviewers: unmockedAsync(
      "IPullRequestPresenter",
      "requestReviewers",
    ),
    setAutoReleaseGateLabel: unmockedAsync(
      "IPullRequestPresenter",
      "setAutoReleaseGateLabel",
    ),
    clearAutoReleaseGateLabels: unmockedAsync(
      "IPullRequestPresenter",
      "clearAutoReleaseGateLabels",
    ),
    recordCheckRun: unmockedAsync("IPullRequestPresenter", "recordCheckRun"),
    recordRevisionCheckRun: unmockedAsync(
      "IPullRequestPresenter",
      "recordRevisionCheckRun",
    ),
    postComment: unmockedAsync("IPullRequestPresenter", "postComment"),
    addLabels: unmockedAsync("IPullRequestPresenter", "addLabels"),
    replyToReviewComment: unmockedAsync(
      "IPullRequestPresenter",
      "replyToReviewComment",
    ),
    squashMerge: unmockedAsync("IPullRequestPresenter", "squashMerge"),
    ...overrides,
  };
}

// ============================================================================
// Handler Layer Mocks
// ============================================================================

export function createMockImplementApplyHandler(
  overrides: Partial<IImplementApplyHandler> = {},
): IImplementApplyHandler {
  return {
    apply: unmockedAsync("IImplementApplyHandler", "apply"),
    escalateWait: unmockedAsync("IImplementApplyHandler", "escalateWait"),
    failThink: unmockedAsync("IImplementApplyHandler", "failThink"),
    ...overrides,
  };
}

export function createMockImplementHandler(
  overrides: Partial<IImplementHandler> = {},
): IImplementHandler {
  return {
    prepare: unmockedAsync("IImplementHandler", "prepare"),
    think: unmockedAsync("IImplementHandler", "think"),
    apply: unmockedAsync("IImplementHandler", "apply"),
    escalateWait: unmockedAsync("IImplementHandler", "escalateWait"),
    failThink: unmockedAsync("IImplementHandler", "failThink"),
    ...overrides,
  };
}

export function createMockImplementDecideHandler(
  overrides: Partial<IImplementDecideHandler> = {},
): IImplementDecideHandler {
  return {
    decide: unmockedAsync("IImplementDecideHandler", "decide"),
    ...overrides,
  };
}

export function createMockRevisePrHandler(
  overrides: Partial<IRevisePrHandler> = {},
): IRevisePrHandler {
  return {
    prepare: unmockedAsync("IRevisePrHandler", "prepare"),
    think: unmockedAsync("IRevisePrHandler", "think"),
    apply: unmockedAsync("IRevisePrHandler", "apply"),
    failThink: unmockedAsync("IRevisePrHandler", "failThink"),
    ...overrides,
  };
}

export function createMockReviseDecideHandler(
  overrides: Partial<IReviseDecideHandler> = {},
): IReviseDecideHandler {
  return {
    decide: unmockedAsync("IReviseDecideHandler", "decide"),
    ...overrides,
  };
}

export function createMockPromoteReleaseHandler(
  overrides: Partial<IPromoteReleaseHandler> = {},
): IPromoteReleaseHandler {
  return {
    prepare: unmockedAsync("IPromoteReleaseHandler", "prepare"),
    think: unmockedAsync("IPromoteReleaseHandler", "think"),
    apply: unmockedAsync("IPromoteReleaseHandler", "apply"),
    failThink: unmockedAsync("IPromoteReleaseHandler", "failThink"),
    mergeEligible: unmockedAsync("IPromoteReleaseHandler", "mergeEligible"),
    ...overrides,
  };
}

export function createMockPromoteReleaseSupport(
  overrides: Partial<IPromoteReleaseSupport> = {},
): IPromoteReleaseSupport {
  return {
    targetStatus: unmockedSync("IPromoteReleaseSupport", "targetStatus"),
    failureStatus: unmockedSync("IPromoteReleaseSupport", "failureStatus"),
    isProjectIntegrationPr: unmockedSync(
      "IPromoteReleaseSupport",
      "isProjectIntegrationPr",
    ),
    isMergedNonDefaultBranchPr: unmockedSync(
      "IPromoteReleaseSupport",
      "isMergedNonDefaultBranchPr",
    ),
    isMergedProjectIntegrationOnTag: unmockedSync(
      "IPromoteReleaseSupport",
      "isMergedProjectIntegrationOnTag",
    ),
    unwrap: unmockedSync("IPromoteReleaseSupport", "unwrap"),
    commitAuthorOf: unmockedSync("IPromoteReleaseSupport", "commitAuthorOf"),
    abortRebase: unmockedSync("IPromoteReleaseSupport", "abortRebase"),
    withDirectError: unmockedSync("IPromoteReleaseSupport", "withDirectError"),
    failWithWait: unmockedAsync("IPromoteReleaseSupport", "failWithWait"),
    terminal: unmockedSync("IPromoteReleaseSupport", "terminal"),
    hold: unmockedAsync("IPromoteReleaseSupport", "hold"),
    keysOf: unmockedSync("IPromoteReleaseSupport", "keysOf"),
    ...overrides,
  };
}

export function createMockEvaluateGateHandler(
  overrides: Partial<IEvaluateGateHandler> = {},
): IEvaluateGateHandler {
  return {
    think: unmockedAsync("IEvaluateGateHandler", "think"),
    apply: unmockedAsync("IEvaluateGateHandler", "apply"),
    ...overrides,
  };
}

export function createMockDecomposeProjectHandler(
  overrides: Partial<IDecomposeProjectHandler> = {},
): IDecomposeProjectHandler {
  return {
    handle: unmockedAsync("IDecomposeProjectHandler", "handle"),
    splitParent: unmockedAsync("IDecomposeProjectHandler", "splitParent"),
    ...overrides,
  };
}

export function createMockWriteSpecHandler(
  overrides: Partial<IWriteSpecHandler> = {},
): IWriteSpecHandler {
  return {
    handle: unmockedAsync("IWriteSpecHandler", "handle"),
    ...overrides,
  };
}

export function createMockSyncKanbanHandler(
  overrides: Partial<ISyncKanbanHandler> = {},
): ISyncKanbanHandler {
  return {
    handle: unmockedAsync("ISyncKanbanHandler", "handle"),
    ...overrides,
  };
}

export function createMockResolveCacheHandler(
  overrides: Partial<IResolveCacheHandler> = {},
): IResolveCacheHandler {
  return {
    handle: unmockedAsync("IResolveCacheHandler", "handle"),
    ...overrides,
  };
}

export function createMockAdvanceParentProjectHandler(
  overrides: Partial<IAdvanceParentProjectHandler> = {},
): IAdvanceParentProjectHandler {
  return {
    handle: unmockedAsync("IAdvanceParentProjectHandler", "handle"),
    ...overrides,
  };
}

export function createMockAutoMergeGate3Handler(
  overrides: Partial<IAutoMergeGate3Handler> = {},
): IAutoMergeGate3Handler {
  return {
    handle: unmockedAsync("IAutoMergeGate3Handler", "handle"),
    ...overrides,
  };
}

export function createMockDeployAndDiscoverHandler(
  overrides: Partial<IDeployAndDiscoverHandler> = {},
): IDeployAndDiscoverHandler {
  return {
    handle: unmockedAsync("IDeployAndDiscoverHandler", "handle"),
    ...overrides,
  };
}

export function createMockTokenScopeHandler(
  overrides: Partial<ITokenScopeHandler> = {},
): ITokenScopeHandler {
  return {
    resolveTokenScope: unmockedAsync("ITokenScopeHandler", "resolveTokenScope"),
    verifyAppRepos: unmockedAsync("ITokenScopeHandler", "verifyAppRepos"),
    resolveDispatchScope: unmockedAsync(
      "ITokenScopeHandler",
      "resolveDispatchScope",
    ),
    dispatchCrossParent: unmockedAsync(
      "ITokenScopeHandler",
      "dispatchCrossParent",
    ),
    ...overrides,
  };
}

// ============================================================================
// Router Layer Mocks
// ============================================================================

export function createMockWorkflowRouter(
  overrides: Partial<IWorkflowRouter> = {},
): IWorkflowRouter {
  return {
    run: unmockedAsync("IWorkflowRouter", "run"),
    ...overrides,
  };
}

export function createMockStageBundleLoader<
  TContext,
  TThinkInput,
  TApplyInput,
  TPrepared,
>(
  overrides: Partial<
    IStageBundleLoader<TContext, TThinkInput, TApplyInput, TPrepared>
  > = {},
): IStageBundleLoader<TContext, TThinkInput, TApplyInput, TPrepared> {
  return {
    load: unmockedAsync("IStageBundleLoader", "load"),
    loadThinkInput: unmockedAsync("IStageBundleLoader", "loadThinkInput"),
    loadApplyInput: unmockedAsync("IStageBundleLoader", "loadApplyInput"),
    persistDirectApplyBundle: unmockedSync(
      "IStageBundleLoader",
      "persistDirectApplyBundle",
    ),
    ...overrides,
  };
}

export function createMockEvaluateGateBundleLoader(
  overrides: Partial<IEvaluateGateBundleLoader> = {},
): IEvaluateGateBundleLoader {
  return {
    persistContextBundle: unmockedAsync(
      "IEvaluateGateBundleLoader",
      "persistContextBundle",
    ),
    loadThinkInput: unmockedAsync(
      "IEvaluateGateBundleLoader",
      "loadThinkInput",
    ),
    persistThinkResult: unmockedSync(
      "IEvaluateGateBundleLoader",
      "persistThinkResult",
    ),
    loadApplyInput: unmockedAsync(
      "IEvaluateGateBundleLoader",
      "loadApplyInput",
    ),
    ...overrides,
  };
}

export function createMockParentProjectContextLoader(
  overrides: Partial<IParentProjectContextLoader> = {},
): IParentProjectContextLoader {
  return {
    fetchHierarchy: unmockedAsync(
      "IParentProjectContextLoader",
      "fetchHierarchy",
    ),
    buildParentAdvanceContext: unmockedAsync(
      "IParentProjectContextLoader",
      "buildParentAdvanceContext",
    ),
    resolveCrossRepoParentTarget: unmockedAsync(
      "IParentProjectContextLoader",
      "resolveCrossRepoParentTarget",
    ),
    buildAdvanceContext: unmockedAsync(
      "IParentProjectContextLoader",
      "buildAdvanceContext",
    ),
    loadAdvanceParentContext: unmockedAsync(
      "IParentProjectContextLoader",
      "loadAdvanceParentContext",
    ),
    ...overrides,
  };
}

export function createMockWorkflowContextLoader(
  overrides: Partial<IWorkflowContextLoader> = {},
): IWorkflowContextLoader {
  return {
    loadSyncKanbanContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadSyncKanbanContext",
    ),
    loadAdvanceParentContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadAdvanceParentContext",
    ),
    loadResolveCacheContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadResolveCacheContext",
    ),
    loadResolveTokenScopeContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadResolveTokenScopeContext",
    ),
    loadVerifyAppReposContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadVerifyAppReposContext",
    ),
    loadResolveDispatchScopeContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadResolveDispatchScopeContext",
    ),
    loadDispatchCrossParentContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadDispatchCrossParentContext",
    ),
    loadDecomposeProjectContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadDecomposeProjectContext",
    ),
    loadWriteSpecContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadWriteSpecContext",
    ),
    loadImplementContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadImplementContext",
    ),
    loadImplementThinkInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadImplementThinkInput",
    ),
    loadImplementApplyInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadImplementApplyInput",
    ),
    loadImplementDecideInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadImplementDecideInput",
    ),
    loadEvaluateGateThinkInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadEvaluateGateThinkInput",
    ),
    loadEvaluateGateApplyInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadEvaluateGateApplyInput",
    ),
    persistEvaluateGateContextBundle: unmockedAsync(
      "IWorkflowContextLoader",
      "persistEvaluateGateContextBundle",
    ),
    persistEvaluateGateThinkResult: unmockedSync(
      "IWorkflowContextLoader",
      "persistEvaluateGateThinkResult",
    ),
    loadRevisePrContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadRevisePrContext",
    ),
    loadRevisePrThinkInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadRevisePrThinkInput",
    ),
    loadRevisePrApplyInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadRevisePrApplyInput",
    ),
    loadReviseDecideInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadReviseDecideInput",
    ),
    loadPromoteReleaseContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadPromoteReleaseContext",
    ),
    loadPromoteReleaseThinkInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadPromoteReleaseThinkInput",
    ),
    loadPromoteReleaseApplyInput: unmockedAsync(
      "IWorkflowContextLoader",
      "loadPromoteReleaseApplyInput",
    ),
    loadDeployAndDiscoverContext: unmockedAsync(
      "IWorkflowContextLoader",
      "loadDeployAndDiscoverContext",
    ),
    loadAutoMergeGate3Context: unmockedAsync(
      "IWorkflowContextLoader",
      "loadAutoMergeGate3Context",
    ),
    rejectUntrustedLabelTrigger: unmockedAsync(
      "IWorkflowContextLoader",
      "rejectUntrustedLabelTrigger",
    ),
    resolveAcceptance: unmockedAsync(
      "IWorkflowContextLoader",
      "resolveAcceptance",
    ),
    persistDirectApplyBundle: unmockedSync(
      "IWorkflowContextLoader",
      "persistDirectApplyBundle",
    ),
    ...overrides,
  };
}

// ============================================================================
// Context DTO Builders (explicit `null` defaults for required callbacks)
// ============================================================================

export function createWriteSpecContext(
  input: Omit<WriteSpecContextDto, "reloadLatestState"> &
    Partial<Pick<WriteSpecContextDto, "reloadLatestState">>,
): WriteSpecContextDto {
  return {
    reloadLatestState: null,
    ...input,
  };
}

export function createDecomposeProjectContext(
  input: Omit<
    DecomposeProjectContextDto,
    "reloadParentBody" | "reloadLatestState"
  > &
    Partial<
      Pick<DecomposeProjectContextDto, "reloadParentBody" | "reloadLatestState">
    >,
): DecomposeProjectContextDto {
  return {
    reloadParentBody: null,
    reloadLatestState: null,
    ...input,
  };
}

export function createEvaluateGateContext(
  input: Omit<EvaluateGateReloadableContext, "reloadLatestState"> &
    Partial<Pick<EvaluateGateReloadableContext, "reloadLatestState">>,
): EvaluateGateReloadableContext {
  return {
    reloadLatestState: null,
    ...input,
  };
}

export function createImplementContext(
  input: Omit<
    ImplementContextDto,
    | "reloadLatestIssue"
    | "reloadIssueBody"
    | "detectReviewResume"
    | "detectOpenPullRequest"
  > &
    Partial<
      Pick<
        ImplementContextDto,
        | "reloadLatestIssue"
        | "reloadIssueBody"
        | "detectReviewResume"
        | "detectOpenPullRequest"
      >
    >,
): ImplementContextDto {
  return {
    reloadLatestIssue: null,
    reloadIssueBody: null,
    detectReviewResume: null,
    detectOpenPullRequest: null,
    ...input,
  };
}

export function createPromoteReleaseContext(
  input: Omit<
    PromoteReleaseContextDto,
    | "loadParentAdvanceContext"
    | "loadCrossRepoParentTarget"
    | "readWorkspaceFile"
  > &
    Partial<
      Pick<
        PromoteReleaseContextDto,
        | "loadParentAdvanceContext"
        | "loadCrossRepoParentTarget"
        | "readWorkspaceFile"
      >
    >,
): PromoteReleaseContextDto {
  return {
    loadParentAdvanceContext: null,
    loadCrossRepoParentTarget: null,
    readWorkspaceFile: null,
    ...input,
  };
}

export function createPromoteReleaseReloadableContext(
  input: Omit<
    PromoteReleaseContextDto & PromoteReleaseReloadableContext,
    | "loadParentAdvanceContext"
    | "loadCrossRepoParentTarget"
    | "readWorkspaceFile"
    | "reloadLatestState"
  > &
    Partial<
      Pick<
        PromoteReleaseContextDto & PromoteReleaseReloadableContext,
        | "loadParentAdvanceContext"
        | "loadCrossRepoParentTarget"
        | "readWorkspaceFile"
        | "reloadLatestState"
      >
    >,
): PromoteReleaseContextDto & PromoteReleaseReloadableContext {
  return {
    loadParentAdvanceContext: null,
    loadCrossRepoParentTarget: null,
    readWorkspaceFile: null,
    reloadLatestState: null,
    ...input,
  };
}

export function createAutoMergeGate3Context(
  input: Omit<
    AutoMergeGate3ContextDto,
    | "loadParentAdvanceContext"
    | "loadCrossRepoParentTarget"
    | "readWorkspaceFile"
  > &
    Partial<
      Pick<
        AutoMergeGate3ContextDto,
        | "loadParentAdvanceContext"
        | "loadCrossRepoParentTarget"
        | "readWorkspaceFile"
      >
    >,
): AutoMergeGate3ContextDto {
  return {
    loadParentAdvanceContext: null,
    loadCrossRepoParentTarget: null,
    readWorkspaceFile: null,
    ...input,
  };
}

export function createRevisePrReloadableContext(
  input: Omit<
    RevisePrContextDto & RevisePrReloadableContext,
    "reloadLatestState"
  > &
    Partial<Pick<RevisePrReloadableContext, "reloadLatestState">>,
): RevisePrContextDto & RevisePrReloadableContext {
  return {
    reloadLatestState: null,
    ...input,
  };
}

export function createSyncKanbanContext(
  input: Omit<
    SyncKanbanContextDto,
    | "loadDefaultBranch"
    | "checkLinkedPullRequestMerged"
    | "loadStaleWaitMergedIssues"
    | "loadLatestIssue"
    | "loadParentAdvanceContext"
    | "loadCrossRepoParentTarget"
  > &
    Partial<
      Pick<
        SyncKanbanContextDto,
        | "loadDefaultBranch"
        | "checkLinkedPullRequestMerged"
        | "loadStaleWaitMergedIssues"
        | "loadLatestIssue"
        | "loadParentAdvanceContext"
        | "loadCrossRepoParentTarget"
      >
    >,
): SyncKanbanContextDto {
  return {
    loadDefaultBranch: null,
    checkLinkedPullRequestMerged: null,
    loadStaleWaitMergedIssues: null,
    loadLatestIssue: null,
    loadParentAdvanceContext: null,
    loadCrossRepoParentTarget: null,
    ...input,
  };
}

export function createDeployAndDiscoverContext(
  input: Omit<
    DeployAndDiscoverContextDto,
    | "loadParentAdvanceContext"
    | "loadCrossRepoParentTarget"
    | "loadLatestIssue"
    | "loadParentConfig"
    | "loadParentDiscoveryState"
  > &
    Partial<
      Pick<
        DeployAndDiscoverContextDto,
        | "loadParentAdvanceContext"
        | "loadCrossRepoParentTarget"
        | "loadLatestIssue"
        | "loadParentConfig"
        | "loadParentDiscoveryState"
      >
    >,
): DeployAndDiscoverContextDto {
  return {
    loadParentAdvanceContext: null,
    loadCrossRepoParentTarget: null,
    loadLatestIssue: null,
    loadParentConfig: null,
    loadParentDiscoveryState: null,
    ...input,
  };
}

/** 分割サブハンドラーを組み立てた実体の PromoteReleaseHandler を単体テスト用に生成する。 */
export function createWiredPromoteReleaseHandler(
  configLogic: IConfigLogic,
  releasePromotionLogic: IReleasePromotionLogic,
  diffGuardrailLogic: IDiffGuardrailLogic,
  oidcAuth: IOidcAuthProvider,
  claudeRepo: IClaudeRepository,
  issuePresenter: IIssuePresenter,
  prPresenter: IPullRequestPresenter,
  kanbanPresenter: IKanbanPresenter,
  shell: IShellExecutor,
  workspace: IGitWorkspace,
  publisher: IGitPublisher | undefined,
  patchVerifier: IPatchVerificationLogic | undefined,
  versionLogic: IVersionLogic,
  stateTransition: IStateTransitionLogic,
  branchLogic: IBranchLogic,
): PromoteReleaseHandler {
  const support = new PromoteReleaseSupport(
    shell,
    stateTransition,
    branchLogic,
  );
  const effects = new PromoteReleaseEffects(
    releasePromotionLogic,
    issuePresenter,
    prPresenter,
    kanbanPresenter,
    versionLogic,
    support,
  );
  const prepareHandler = new PromoteReleasePrepareHandler(
    releasePromotionLogic,
    oidcAuth,
    prPresenter,
    shell,
    workspace,
    support,
    effects,
  );
  const thinkHandler = new PromoteReleaseThinkHandler(
    configLogic,
    releasePromotionLogic,
    claudeRepo,
    issuePresenter,
    shell,
    workspace,
    stateTransition,
    support,
    effects,
  );
  const applyHandler = new PromoteReleaseApplyHandler(
    releasePromotionLogic,
    diffGuardrailLogic,
    issuePresenter,
    prPresenter,
    shell,
    workspace,
    publisher,
    patchVerifier,
    support,
    effects,
    thinkHandler,
  );
  return new PromoteReleaseHandler(
    stateTransition,
    prepareHandler,
    thinkHandler,
    applyHandler,
  );
}

/** 分割サブハンドラーを組み立てた実体の RevisePrHandler を単体テスト用に生成する。 */
export function createWiredRevisePrHandler(
  configLogic: IConfigLogic,
  revisionLogic: IRevisionLogic,
  protectedPathLogic: IProtectedPathLogic,
  kanbanLogic: IKanbanLogic,
  claudeRepo: IClaudeRepository,
  issuePresenter: IIssuePresenter,
  prPresenter: IPullRequestPresenter,
  kanbanPresenter: IKanbanPresenter,
  shell: IShellExecutor,
  git: IGitWorkspace,
  publisher: IGitPublisher | undefined,
  patchVerifier: IPatchVerificationLogic | undefined,
  stateTransition: IStateTransitionLogic,
  branchLogic: IBranchLogic,
  riskLogic: IRiskLogic,
  executionProfileLogic?: IExecutionProfileLogic,
): RevisePrHandler {
  const thinkHandler = new RevisePrThinkHandler(
    configLogic,
    revisionLogic,
    kanbanLogic,
    claudeRepo,
    shell,
    git,
    executionProfileLogic,
  );
  const applySupport = new RevisePrApplySupport(
    revisionLogic,
    issuePresenter,
    prPresenter,
    kanbanPresenter,
    git,
    stateTransition,
    riskLogic,
    thinkHandler,
  );
  return new RevisePrHandler(
    revisionLogic,
    protectedPathLogic,
    issuePresenter,
    prPresenter,
    kanbanPresenter,
    git,
    publisher,
    patchVerifier,
    stateTransition,
    branchLogic,
    thinkHandler,
    applySupport,
  );
}
