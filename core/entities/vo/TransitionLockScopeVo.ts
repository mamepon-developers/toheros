import { ValueObject } from "./ValueObject.ts";

export const TRANSITION_LOCK_SCOPE_VALUES = [
  "issue",
  "issue_or_pr",
  "parent_issue",
  "deploy",
] as const;
export type TransitionLockScopeValue =
  (typeof TRANSITION_LOCK_SCOPE_VALUES)[number];

/**
 * 状態遷移ステージの同時実行制御ロックスコープ。
 * - `issue`: `toheros-<repo>-issue-<N>`
 * - `issue_or_pr`: `toheros-<repo>-issue-<N>`（Issue 未紐付け PR は `toheros-<repo>-pr-<M>` にフォールバック）
 * - `parent_issue`: `toheros-<repo>-issue-<親N>`
 * - `deploy`: `toheros-<repo>-deploy`
 */
export class TransitionLockScopeVo extends ValueObject<TransitionLockScopeValue> {
  protected validator(value: TransitionLockScopeValue): boolean {
    return (TRANSITION_LOCK_SCOPE_VALUES as readonly string[]).includes(value);
  }
}
