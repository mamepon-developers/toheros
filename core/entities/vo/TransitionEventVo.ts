import { ValueObject } from "./ValueObject.ts";

export const TRANSITION_EVENT_VALUES = [
  "issues.opened",
  "issues.labeled",
  "issues.closed",
  "pull_request.opened",
  "pull_request.edited",
  "pull_request.synchronize",
  "pull_request.labeled",
  "pull_request.closed",
  "pull_request_review.submitted",
  "workflow_run.completed",
  "push",
  "workflow_dispatch",
  "internal.advance_parent",
] as const;
export type TransitionEventValue = (typeof TRANSITION_EVENT_VALUES)[number];

/** 状態遷移を起動するイベント種別（`<event>.<action>` 形式）。 */
export class TransitionEventVo extends ValueObject<TransitionEventValue> {
  protected validator(value: TransitionEventValue): boolean {
    return (TRANSITION_EVENT_VALUES as readonly string[]).includes(value);
  }
}
