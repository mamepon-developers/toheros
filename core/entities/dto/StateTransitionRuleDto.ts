import type {
  KanbanStatus,
  TextVo,
  TransitionActorPolicyVo,
  TransitionEventVo,
  TransitionGuardIdVo,
  TransitionLockScopeVo,
} from "../vo/index.ts";

/** 状態遷移表の 1 行（ステージ・遷移元・イベント・実行者・ガード・遷移先・失敗時遷移先・ロックスコープ）。 */
export interface StateTransitionRuleDto {
  readonly stage: TextVo;
  readonly from: readonly KanbanStatus[];
  readonly on: TransitionEventVo;
  readonly actor: TransitionActorPolicyVo;
  readonly guard: TransitionGuardIdVo;
  readonly to: KanbanStatus;
  readonly onFailure: KanbanStatus;
  readonly lockScope: TransitionLockScopeVo;
}
