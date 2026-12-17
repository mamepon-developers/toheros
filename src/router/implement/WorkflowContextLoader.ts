import { inject, injectable } from "inversify";
import type * as dto from "../../../core/entities/dto/index.ts";
import type { TransitionEventVo } from "../../../core/entities/vo/index.ts";
import type { IClientPullRequestApi } from "../../client/interfaces/IClientPullRequestApi.ts";
import { DI_TYPES } from "../../DITypes.ts";
import type { AutoMergeGate3ContextDto } from "../../handler/interfaces/IAutoMergeGate3Handler.ts";
import type { DecomposeProjectContextDto } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type { DeployAndDiscoverContextDto } from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { EvaluateGateReloadableContext } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type { ImplementContextDto } from "../../handler/interfaces/IImplementHandler.ts";
import type {
  PromoteReleaseContextDto,
  PromoteReleaseReloadableContext,
} from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { RevisePrReloadableContext } from "../../handler/interfaces/IRevisePrHandler.ts";
import type { SyncKanbanContextDto } from "../../handler/interfaces/ISyncKanbanHandler.ts";
import type { WriteSpecContextDto } from "../../handler/interfaces/IWriteSpecHandler.ts";
import type { IAcceptanceContextLoader } from "../interfaces/IAcceptanceContextLoader.ts";
import type {
  EvaluateGateApplyStageInput,
  IEvaluateGateBundleLoader,
} from "../interfaces/IEvaluateGateBundleLoader.ts";
import type { IPromoteReleaseContextLoader } from "../interfaces/IPromoteReleaseContextLoader.ts";
import type { IRevisePrContextLoader } from "../interfaces/IRevisePrContextLoader.ts";
import type { IStageBundleLoader } from "../interfaces/IStageBundleLoader.ts";
import type { IStageContextLoader } from "../interfaces/IStageContextLoader.ts";
import type { ITokenScopeContextLoader } from "../interfaces/ITokenScopeContextLoader.ts";
import type { IWorkflowContextLoader } from "../interfaces/IWorkflowContextLoader.ts";
import type { IParentProjectContextLoader } from "../interfaces/shared/IParentProjectContextLoader.ts";
import type { IRouterConfigSource } from "../interfaces/shared/IRouterConfigSource.ts";
import type { ITrustPolicy } from "../interfaces/shared/ITrustPolicy.ts";

@injectable()
export class WorkflowContextLoader implements IWorkflowContextLoader {
  constructor(
    @inject(DI_TYPES.TrustPolicy) private readonly trustPolicy: ITrustPolicy,
    @inject(DI_TYPES.RouterConfigSource)
    private readonly configSource: IRouterConfigSource,
    @inject(DI_TYPES.ParentProjectContextLoader)
    private readonly parentLoader: IParentProjectContextLoader,
    @inject(DI_TYPES.ResolveCacheContextLoader)
    private readonly resolveCacheLoader: IStageContextLoader<dto.ResolveCacheContextDto>,
    @inject(DI_TYPES.SyncKanbanContextLoader)
    private readonly syncKanbanLoader: IStageContextLoader<SyncKanbanContextDto>,
    @inject(DI_TYPES.EvaluateGateBundleLoader)
    private readonly evaluateGateBundleLoader: IEvaluateGateBundleLoader,
    @inject(DI_TYPES.WriteSpecContextLoader)
    private readonly writeSpecLoader: IStageContextLoader<WriteSpecContextDto>,
    @inject(DI_TYPES.DecomposeProjectContextLoader)
    private readonly decomposeProjectLoader: IStageContextLoader<DecomposeProjectContextDto>,
    @inject(DI_TYPES.AutoMergeGate3ContextLoader)
    private readonly autoMergeGate3Loader: IStageContextLoader<AutoMergeGate3ContextDto>,
    @inject(DI_TYPES.DeployAndDiscoverContextLoader)
    private readonly deployAndDiscoverLoader: IStageContextLoader<DeployAndDiscoverContextDto>,
    @inject(DI_TYPES.ImplementContextLoader)
    private readonly implementLoader: IStageContextLoader<ImplementContextDto>,
    @inject(DI_TYPES.ImplementBundleLoader)
    private readonly implementBundleLoader: IStageBundleLoader<
      ImplementContextDto,
      dto.ImplementThinkStageInputDto,
      dto.ImplementApplyStageInputDto,
      dto.ImplementPrepareDto
    >,
    @inject(DI_TYPES.RevisePrContextLoader)
    private readonly revisePrLoader: IRevisePrContextLoader,
    @inject(DI_TYPES.RevisePrBundleLoader)
    private readonly revisePrBundleLoader: IStageBundleLoader<
      dto.RevisePrContextDto & RevisePrReloadableContext,
      dto.RevisePrThinkStageInputDto,
      dto.RevisePrApplyStageInputDto,
      dto.RevisePrPrepareDto
    >,
    @inject(DI_TYPES.PromoteReleaseContextLoader)
    private readonly promoteReleaseLoader: IPromoteReleaseContextLoader,
    @inject(DI_TYPES.PromoteReleaseBundleLoader)
    private readonly promoteReleaseBundleLoader: IStageBundleLoader<
      PromoteReleaseContextDto & PromoteReleaseReloadableContext,
      dto.PromoteReleaseThinkStageInputDto,
      dto.PromoteReleaseApplyStageInputDto,
      dto.PromoteReleasePrepareDto
    >,
    @inject(DI_TYPES.AcceptanceContextLoader)
    private readonly acceptanceLoader: IAcceptanceContextLoader,
    @inject(DI_TYPES.ClientPullRequestApi)
    private readonly prApi: IClientPullRequestApi,
    @inject(DI_TYPES.TokenScopeContextLoader)
    private readonly tokenScopeLoader: ITokenScopeContextLoader,
  ) {}
  loadAdvanceParentContext(): Promise<dto.AdvanceParentProjectContextDto> {
    return this.parentLoader.loadAdvanceParentContext();
  }
  loadResolveCacheContext(): Promise<dto.ResolveCacheContextDto> {
    return this.resolveCacheLoader.load();
  }
  loadResolveTokenScopeContext(): Promise<dto.ResolveTokenScopeInputDto> {
    return this.tokenScopeLoader.loadResolveTokenScopeContext();
  }
  loadVerifyAppReposContext(): Promise<dto.VerifyAppReposContextDto> {
    return this.tokenScopeLoader.loadVerifyAppReposContext();
  }
  loadResolveDispatchScopeContext(): Promise<dto.ResolveDispatchScopeContextDto> {
    return this.tokenScopeLoader.loadResolveDispatchScopeContext();
  }
  loadDispatchCrossParentContext(): Promise<dto.DispatchCrossParentContextDto> {
    return this.tokenScopeLoader.loadDispatchCrossParentContext();
  }
  loadSyncKanbanContext(): Promise<SyncKanbanContextDto> {
    return this.syncKanbanLoader.load();
  }
  loadDecomposeProjectContext(): Promise<DecomposeProjectContextDto> {
    return this.decomposeProjectLoader.load();
  }
  loadWriteSpecContext(): Promise<WriteSpecContextDto> {
    return this.writeSpecLoader.load();
  }
  loadImplementContext(): Promise<ImplementContextDto> {
    return this.implementLoader.load();
  }
  loadImplementThinkInput(): Promise<dto.ImplementThinkStageInputDto> {
    return this.implementBundleLoader.loadThinkInput();
  }
  loadImplementApplyInput(): Promise<dto.ImplementApplyStageInputDto> {
    return this.implementBundleLoader.loadApplyInput();
  }
  loadImplementDecideInput(): Promise<dto.ImplementThinkStageInputDto> {
    return this.implementBundleLoader.loadThinkInput();
  }
  loadEvaluateGateThinkInput(): Promise<EvaluateGateReloadableContext> {
    return this.evaluateGateBundleLoader.loadThinkInput();
  }
  loadEvaluateGateApplyInput(): Promise<EvaluateGateApplyStageInput> {
    return this.evaluateGateBundleLoader.loadApplyInput();
  }
  persistEvaluateGateContextBundle(): Promise<void> {
    return this.evaluateGateBundleLoader.persistContextBundle();
  }
  persistEvaluateGateThinkResult(result: dto.EvaluateGateThinkResultDto): void {
    this.evaluateGateBundleLoader.persistThinkResult(result);
  }
  loadRevisePrContext(): Promise<
    dto.RevisePrContextDto & RevisePrReloadableContext
  > {
    return this.revisePrLoader.load();
  }
  loadRevisePrThinkInput(): Promise<dto.RevisePrThinkStageInputDto> {
    return this.revisePrBundleLoader.loadThinkInput();
  }
  loadRevisePrApplyInput(): Promise<dto.RevisePrApplyStageInputDto> {
    return this.revisePrBundleLoader.loadApplyInput();
  }
  loadReviseDecideInput(): Promise<dto.RevisePrThinkStageInputDto> {
    return this.revisePrBundleLoader.loadThinkInput();
  }
  loadPromoteReleaseContext(): Promise<
    PromoteReleaseContextDto & PromoteReleaseReloadableContext
  > {
    return this.promoteReleaseLoader.load();
  }
  loadPromoteReleaseThinkInput(): Promise<dto.PromoteReleaseThinkStageInputDto> {
    return this.promoteReleaseBundleLoader.loadThinkInput();
  }
  loadPromoteReleaseApplyInput(): Promise<dto.PromoteReleaseApplyStageInputDto> {
    return this.promoteReleaseBundleLoader.loadApplyInput();
  }
  rejectUntrustedLabelTrigger(): Promise<string | null> {
    return this.trustPolicy.rejectUntrustedLabelTrigger(
      this.configSource.repo(),
      this.configSource.readEventPayload(),
      this.prApi,
    );
  }
  loadAutoMergeGate3Context(): Promise<AutoMergeGate3ContextDto> {
    return this.autoMergeGate3Loader.load();
  }
  resolveAcceptance(input: {
    readonly stage: string;
    readonly event: TransitionEventVo;
  }): Promise<dto.WorkflowAcceptanceDto> {
    return this.acceptanceLoader.resolveAcceptance(input);
  }
  persistDirectApplyBundle(
    input: Parameters<
      NonNullable<IWorkflowContextLoader["persistDirectApplyBundle"]>
    >[0],
  ): void {
    const loader =
      input.kind === "implement"
        ? this.implementBundleLoader
        : input.kind === "revise-pr"
          ? this.revisePrBundleLoader
          : this.promoteReleaseBundleLoader;
    loader.persistDirectApplyBundle?.({
      context: input.context as never,
      prepared: input.prepared as never,
    });
  }
  loadDeployAndDiscoverContext(): Promise<DeployAndDiscoverContextDto> {
    return this.deployAndDiscoverLoader.load();
  }
}
