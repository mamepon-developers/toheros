import { DI_TYPES } from "../../DITypes.ts";
import type { WorkflowStageName } from "../interfaces/IWorkflowRouter.ts";

/**
 * ステージ名から、WorkflowRouter が当該ステージの実行に必要とする Handler の DI 識別子への対応表。
 * `WorkflowRouter` の起動時検証および各 case 分岐で使用する Handler と一致させる。
 * Handler を使わないステージ（`resolve-lock`）は空配列とする。
 */
export const STAGE_HANDLER_REQUIREMENTS: Readonly<
  Record<WorkflowStageName, readonly symbol[]>
> = {
  "sync-kanban": [DI_TYPES.SyncKanbanHandler],
  "resolve-cache": [DI_TYPES.ResolveCacheHandler],
  "resolve-token-scope": [DI_TYPES.TokenScopeHandler],
  "verify-app-repos": [DI_TYPES.TokenScopeHandler],
  "resolve-dispatch-scope": [DI_TYPES.TokenScopeHandler],
  "dispatch-cross-parent": [DI_TYPES.TokenScopeHandler],
  "resolve-lock": [],
  "advance-parent": [DI_TYPES.AdvanceParentProjectHandler],
  "decompose-project": [DI_TYPES.DecomposeProjectHandler],
  "split-parent-project": [DI_TYPES.DecomposeProjectHandler],
  "write-spec": [DI_TYPES.WriteSpecHandler],
  "implement-prepare": [DI_TYPES.ImplementHandler],
  "implement-decide": [DI_TYPES.ImplementDecideHandler],
  "implement-think": [DI_TYPES.ImplementHandler],
  "implement-apply": [DI_TYPES.ImplementHandler],
  "evaluate-gate-think": [DI_TYPES.EvaluateGateHandler],
  "evaluate-gate-apply": [DI_TYPES.EvaluateGateHandler],
  "revise-pr-prepare": [DI_TYPES.RevisePrHandler],
  "revise-pr-decide": [DI_TYPES.ReviseDecideHandler],
  "revise-pr-think": [DI_TYPES.RevisePrHandler],
  "revise-pr-apply": [DI_TYPES.RevisePrHandler],
  "promote-release-prepare": [DI_TYPES.PromoteReleaseHandler],
  "promote-release-think": [DI_TYPES.PromoteReleaseHandler],
  "promote-release-apply": [DI_TYPES.PromoteReleaseHandler],
  "auto-merge-gate3": [DI_TYPES.AutoMergeGate3Handler],
  "deploy-and-discover": [DI_TYPES.DeployAndDiscoverHandler],
};
