import type { StateTransitionRuleDto } from "../dto/index.ts";
import {
  FlagVo,
  KanbanStatus,
  TextVo,
  TransitionActorPolicyVo,
  TransitionEventVo,
  TransitionGuardIdVo,
  TransitionLockScopeVo,
} from "../vo/index.ts";

/** 状態遷移表に登場するステージ名（9 ワークフロー + advance-parent）。 */
export const TRANSITION_STAGE_NAMES = [
  "spec-writer",
  "project-decomposer",
  "implementer",
  "review-gate",
  "revise-pr",
  "approve-release",
  "auto-merge-gate3",
  "kanban-sync",
  "deploy-and-loop",
  "advance-parent",
] as const;

type RuleInput = {
  readonly stage: (typeof TRANSITION_STAGE_NAMES)[number];
  readonly from: readonly KanbanStatus[];
  readonly on: ConstructorParameters<typeof TransitionEventVo>[0];
  readonly actor: ConstructorParameters<typeof TransitionActorPolicyVo>[0];
  readonly guard: ConstructorParameters<typeof TransitionGuardIdVo>[0];
  readonly guards?: readonly ConstructorParameters<
    typeof TransitionGuardIdVo
  >[0][];
  readonly completionGuards?: readonly ConstructorParameters<
    typeof TransitionGuardIdVo
  >[0][];
  readonly via?: KanbanStatus | null;
  readonly to: KanbanStatus;
  readonly alternateTargets?: readonly KanbanStatus[];
  readonly onFailure: KanbanStatus;
  readonly canEscalateToWait?: boolean;
  readonly lockScope: ConstructorParameters<typeof TransitionLockScopeVo>[0];
};

const rule = (r: RuleInput): StateTransitionRuleDto =>
  Object.freeze({
    stage: new TextVo(r.stage),
    from: Object.freeze([...r.from]),
    on: new TransitionEventVo(r.on),
    actor: new TransitionActorPolicyVo(r.actor),
    guard: new TransitionGuardIdVo(r.guard),
    guards: Object.freeze(
      (r.guards ?? (r.guard === "none" ? [] : [r.guard])).map(
        (g) => new TransitionGuardIdVo(g),
      ),
    ),
    completionGuards: Object.freeze(
      (r.completionGuards ?? []).map((g) => new TransitionGuardIdVo(g)),
    ),
    via: r.via ?? null,
    to: r.to,
    alternateTargets: Object.freeze([...(r.alternateTargets ?? [])]),
    onFailure: r.onFailure,
    canEscalateToWait: new FlagVo(r.canEscalateToWait ?? true),
    lockScope: new TransitionLockScopeVo(r.lockScope),
  });

const S = KanbanStatus;

/** 状態遷移と同時実行ロックスコープの唯一の正本テーブル。 */
export const STATE_TRANSITIONS: readonly StateTransitionRuleDto[] =
  Object.freeze([
    rule({
      stage: "spec-writer",
      from: [S.Backlog],
      on: "issues.labeled",
      actor: "trusted_collaborator",
      guard: "none",
      to: S.Backlog,
      onFailure: S.Wait,
      canEscalateToWait: false,
      lockScope: "issue",
    }),
    rule({
      stage: "project-decomposer",
      from: [S.ProjectGroup],
      on: "issues.labeled",
      actor: "trusted_collaborator",
      guard: "none",
      to: S.ProjectGroup,
      onFailure: S.Wait,
      lockScope: "issue",
    }),
    rule({
      stage: "project-decomposer",
      from: [S.TaskGroup],
      on: "issues.labeled",
      actor: "trusted_collaborator",
      guard: "none",
      to: S.TaskGroup,
      onFailure: S.Wait,
      lockScope: "issue",
    }),
    rule({
      stage: "implementer",
      from: [S.Ready],
      on: "issues.labeled",
      actor: "trusted_collaborator",
      guard: "risk_matrix_allowed",
      completionGuards: ["acceptance_criteria_satisfied"],
      via: S.InProgress,
      to: S.InReview,
      onFailure: S.Wait,
      lockScope: "issue",
    }),
    rule({
      stage: "review-gate",
      from: [S.InReview, S.Wait],
      on: "pull_request.opened",
      actor: "any",
      guard: "none",
      to: S.InReview,
      onFailure: S.Wait,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "review-gate",
      from: [S.InReview, S.Wait],
      on: "pull_request.synchronize",
      actor: "any",
      guard: "none",
      to: S.InReview,
      onFailure: S.Wait,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "review-gate",
      from: [S.InReview, S.Wait],
      on: "pull_request.labeled",
      actor: "trusted_collaborator",
      guard: "none",
      to: S.InReview,
      onFailure: S.Wait,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "revise-pr",
      from: [S.InReview, S.Wait],
      on: "pull_request_review.submitted",
      actor: "trusted_collaborator",
      guard: "acceptance_criteria_satisfied",
      completionGuards: ["acceptance_criteria_satisfied"],
      via: S.InProgress,
      to: S.InReview,
      onFailure: S.Wait,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "revise-pr",
      from: [S.InReview],
      on: "workflow_run.completed",
      actor: "trusted_collaborator",
      guard: "acceptance_criteria_satisfied",
      completionGuards: ["acceptance_criteria_satisfied"],
      via: S.InProgress,
      to: S.InReview,
      onFailure: S.Wait,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "approve-release",
      from: [S.InReview, S.Wait],
      on: "pull_request_review.submitted",
      actor: "trusted_collaborator",
      guard: "review_gate_passed",
      guards: ["review_gate_passed", "acceptance_criteria_satisfied"],
      to: S.Release,
      onFailure: S.Wait,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "approve-release",
      from: [S.ProjectGroup],
      on: "pull_request.closed",
      actor: "trusted_collaborator",
      guard: "none",
      to: S.ProjectGroup,
      onFailure: S.Wait,
      canEscalateToWait: false,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "approve-release",
      from: [S.TaskGroup],
      on: "pull_request.closed",
      actor: "trusted_collaborator",
      guard: "none",
      to: S.TaskGroup,
      onFailure: S.Wait,
      canEscalateToWait: false,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "auto-merge-gate3",
      from: [S.InReview],
      on: "pull_request.labeled",
      actor: "trusted_collaborator",
      guard: "gate3_passed",
      guards: ["gate3_passed", "acceptance_criteria_satisfied"],
      to: S.Release,
      onFailure: S.Wait,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "auto-merge-gate3",
      from: [S.InReview],
      on: "workflow_run.completed",
      actor: "trusted_collaborator",
      guard: "gate3_passed",
      guards: ["gate3_passed", "acceptance_criteria_satisfied"],
      to: S.Release,
      onFailure: S.Wait,
      lockScope: "issue_or_pr",
    }),
    rule({
      stage: "kanban-sync",
      from: [S.ProjectGroup, S.TaskGroup],
      on: "issues.closed",
      actor: "any",
      guard: "none",
      to: S.Done,
      onFailure: S.Wait,
      canEscalateToWait: false,
      lockScope: "issue",
    }),
    rule({
      stage: "kanban-sync",
      from: [S.Backlog, S.Ready, S.InProgress, S.InReview, S.Release, S.Wait],
      on: "issues.closed",
      actor: "any",
      guard: "none",
      to: S.Release,
      onFailure: S.Wait,
      canEscalateToWait: false,
      lockScope: "issue",
    }),
    rule({
      stage: "kanban-sync",
      from: [S.Backlog, S.Wait],
      on: "issues.labeled",
      actor: "any",
      guard: "none",
      to: S.Ready,
      alternateTargets: [S.ProjectGroup, S.TaskGroup],
      onFailure: S.Wait,
      canEscalateToWait: false,
      lockScope: "issue",
    }),
    rule({
      stage: "kanban-sync",
      from: [S.Wait],
      on: "pull_request.closed",
      actor: "any",
      guard: "none",
      to: S.Release,
      alternateTargets: [S.Done],
      onFailure: S.Wait,
      canEscalateToWait: false,
      lockScope: "issue",
    }),
    rule({
      stage: "deploy-and-loop",
      from: [S.Release],
      on: "push",
      actor: "system",
      guard: "none",
      to: S.Release,
      onFailure: S.Wait,
      lockScope: "deploy",
    }),
    rule({
      stage: "deploy-and-loop",
      from: [S.Release],
      on: "workflow_dispatch",
      actor: "system",
      guard: "none",
      to: S.Release,
      onFailure: S.Wait,
      lockScope: "deploy",
    }),
    rule({
      stage: "advance-parent",
      from: [S.ProjectGroup],
      on: "internal.advance_parent",
      actor: "system",
      guard: "all_children_done",
      to: S.ProjectGroup,
      alternateTargets: [S.InProgress, S.InReview, S.Wait, S.Done],
      onFailure: S.Wait,
      canEscalateToWait: false,
      lockScope: "parent_issue",
    }),
    rule({
      stage: "advance-parent",
      from: [S.TaskGroup, S.Backlog, S.Ready, S.InProgress, S.InReview, S.Wait],
      on: "internal.advance_parent",
      actor: "system",
      guard: "all_children_done",
      to: S.TaskGroup,
      alternateTargets: [S.InProgress, S.InReview, S.Wait, S.Done, S.Release],
      onFailure: S.Wait,
      canEscalateToWait: false,
      lockScope: "parent_issue",
    }),
  ]);
