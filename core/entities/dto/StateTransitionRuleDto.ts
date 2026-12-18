import type {
  FlagVo,
  KanbanStatus,
  TextVo,
  TransitionActorPolicyVo,
  TransitionEventVo,
  TransitionGuardIdVo,
  TransitionLockScopeVo,
} from "../vo/index.ts";

/** 状態遷移表の 1 行（ステージ・遷移元・イベント・実行者・ガード・経由状態・遷移先・代替遷移先・失敗時遷移先・Wait退避有無・ロックスコープ）。 */
export interface StateTransitionRuleDto {
  readonly stage: TextVo;
  readonly from: readonly KanbanStatus[];
  readonly on: TransitionEventVo;
  readonly actor: TransitionActorPolicyVo;
  readonly guard: TransitionGuardIdVo;
  readonly guards: readonly TransitionGuardIdVo[];
  readonly completionGuards: readonly TransitionGuardIdVo[];
  readonly via: KanbanStatus | null;
  readonly to: KanbanStatus;
  readonly alternateTargets: readonly KanbanStatus[];
  readonly onFailure: KanbanStatus;
  readonly canEscalateToWait: FlagVo;
  readonly lockScope: TransitionLockScopeVo;
}
