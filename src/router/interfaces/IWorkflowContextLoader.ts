import type {
  AdvanceParentProjectContextDto,
  DispatchCrossParentContextDto,
  EvaluateGateThinkResultDto,
  ImplementApplyStageInputDto,
  ImplementPrepareDto,
  ImplementThinkStageInputDto,
  PromoteReleaseApplyStageInputDto,
  PromoteReleasePrepareDto,
  PromoteReleaseThinkStageInputDto,
  ResolveCacheContextDto,
  ResolveDispatchScopeContextDto,
  ResolveTokenScopeInputDto,
  RevisePrApplyStageInputDto,
  RevisePrContextDto,
  RevisePrPrepareDto,
  RevisePrThinkStageInputDto,
  VerifyAppReposContextDto,
  WorkflowAcceptanceDto,
} from "../../../core/entities/dto/index.ts";
import type { TransitionEventVo } from "../../../core/entities/vo/index.ts";
import type { AutoMergeGate3ContextDto } from "../../handler/interfaces/IAutoMergeGate3Handler.ts";
import type { DecomposeProjectContextDto } from "../../handler/interfaces/IDecomposeProjectHandler.ts";
import type { DeployAndDiscoverContextDto } from "../../handler/interfaces/IDeployAndDiscoverHandler.ts";
import type { EvaluateGateReloadableContext } from "../../handler/interfaces/IEvaluateGateHandler.ts";
import type { ImplementContextDto } from "../../handler/interfaces/IImplementHandler.ts";
import type { PromoteReleaseContextDto } from "../../handler/interfaces/IPromoteReleaseHandler.ts";
import type { SyncKanbanContextDto } from "../../handler/interfaces/ISyncKanbanHandler.ts";
import type { WriteSpecContextDto } from "../../handler/interfaces/IWriteSpecHandler.ts";
import type { EvaluateGateApplyStageInput } from "./IEvaluateGateBundleLoader.ts";

export interface IWorkflowContextLoader {
  loadSyncKanbanContext(): Promise<SyncKanbanContextDto>;
  /** 親統合進行ステージの入力（`STAGE_PARENT_ISSUE_NUMBER`）。Read-Only。 */
  loadAdvanceParentContext(): Promise<AdvanceParentProjectContextDto>;
  loadResolveCacheContext(): Promise<ResolveCacheContextDto>;
  loadResolveTokenScopeContext(): Promise<ResolveTokenScopeInputDto>;
  loadVerifyAppReposContext(): Promise<VerifyAppReposContextDto>;
  loadResolveDispatchScopeContext(): Promise<ResolveDispatchScopeContextDto>;
  loadDispatchCrossParentContext(): Promise<DispatchCrossParentContextDto>;
  loadDecomposeProjectContext(): Promise<DecomposeProjectContextDto>;
  loadWriteSpecContext(): Promise<WriteSpecContextDto>;
  loadImplementContext(): Promise<ImplementContextDto>;
  loadImplementThinkInput(): Promise<ImplementThinkStageInputDto>;
  loadImplementApplyInput(): Promise<ImplementApplyStageInputDto>;
  /** implement-decide ステージ入力（Think 入力と同形の `context` + `prepared`）。 */
  loadImplementDecideInput(): Promise<ImplementThinkStageInputDto>;
  loadEvaluateGateThinkInput(): Promise<EvaluateGateReloadableContext>;
  loadEvaluateGateApplyInput(): Promise<EvaluateGateApplyStageInput>;
  persistEvaluateGateContextBundle?(): Promise<void>;
  persistEvaluateGateThinkResult?(result: EvaluateGateThinkResultDto): void;
  loadRevisePrContext(): Promise<RevisePrContextDto>;
  loadRevisePrThinkInput(): Promise<RevisePrThinkStageInputDto>;
  loadRevisePrApplyInput(): Promise<RevisePrApplyStageInputDto>;
  /** revise-pr-decide ステージ入力（Think 入力と同形の `context` + `prepared`）。 */
  loadReviseDecideInput(): Promise<RevisePrThinkStageInputDto>;
  loadPromoteReleaseContext(): Promise<PromoteReleaseContextDto>;
  loadPromoteReleaseThinkInput(): Promise<PromoteReleaseThinkStageInputDto>;
  loadPromoteReleaseApplyInput(): Promise<PromoteReleaseApplyStageInputDto>;
  loadDeployAndDiscoverContext(): Promise<DeployAndDiscoverContextDto>;
  loadAutoMergeGate3Context(): Promise<AutoMergeGate3ContextDto>;
  /** `labeled` 起動イベントのラベル名・付与者が信頼できなければ拒否理由を返す（許可なら null）。 */
  rejectUntrustedLabelTrigger(): Promise<string | null>;
  /**
   * lockKey（`toheros-<owner>/<repo>-issue-<N>`、Issue 未紐付け PR は `-pr-<M>`）を解決し、
   * 状態遷移表による事前受付判定を返す。Read-Only（外部書き込みなし）。
   */
  resolveAcceptance(input: {
    readonly stage: string;
    readonly event: TransitionEventVo;
  }): Promise<WorkflowAcceptanceDto>;
  /**
   * Think をスキップして Apply へ直行する経路（`ready_direct` / `escalated_wait`）で、
   * Prepare が未出力の場合にコンテキスト成果物 JSON を書き出す。
   */
  persistDirectApplyBundle?(
    input:
      | {
          readonly kind: "implement";
          readonly context: ImplementContextDto;
          readonly prepared: ImplementPrepareDto;
        }
      | {
          readonly kind: "revise-pr";
          readonly context: RevisePrContextDto;
          readonly prepared: RevisePrPrepareDto;
        }
      | {
          readonly kind: "promote-release";
          readonly context: PromoteReleaseContextDto;
          readonly prepared: PromoteReleasePrepareDto;
        },
  ): void;
}
