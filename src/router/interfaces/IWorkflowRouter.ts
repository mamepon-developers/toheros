import type { LogicResult } from "../../../core/entities/errors/index.ts";
export const WORKFLOW_STAGES = [
  "sync-kanban",
  "resolve-cache",
  "resolve-lock",
  "advance-parent",
  "decompose-project",
  "write-spec",
  "implement",
  "implement-prepare",
  "implement-decide",
  "implement-think",
  "implement-apply",
  // 単一ジョブ互換ステージ（旧ワークフロー・テスト向けに廃止せず互換維持）。標準の 3 ジョブ経路は resolve-lock -> evaluate-gate-think -> evaluate-gate-apply。
  "evaluate-gate",
  "evaluate-gate-think",
  "evaluate-gate-apply",
  "revise-pr",
  "revise-pr-prepare",
  "revise-pr-decide",
  "revise-pr-think",
  "revise-pr-apply",
  "promote-release",
  "promote-release-prepare",
  "promote-release-think",
  "promote-release-apply",
  "auto-merge-gate3",
  "deploy-and-discover",
] as const;
export type WorkflowStageName = (typeof WORKFLOW_STAGES)[number];
export interface IWorkflowRouter {
  run(stage: WorkflowStageName | string): Promise<LogicResult<unknown>>;
}
