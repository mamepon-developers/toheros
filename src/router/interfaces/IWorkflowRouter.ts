import type { LogicResult } from "../../../core/entities/errors/index.ts";
export const WORKFLOW_STAGES = [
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
  "implement-prepare",
  "implement-decide",
  "implement-think",
  "implement-apply",
  "evaluate-gate-think",
  "evaluate-gate-apply",
  "revise-pr-prepare",
  "revise-pr-decide",
  "revise-pr-think",
  "revise-pr-apply",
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
