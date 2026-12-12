import { ValueObject } from "./ValueObject.ts";

export const TRANSITION_ACTOR_POLICY_VALUES = [
  "trusted_collaborator",
  "any",
  "system",
] as const;
export type TransitionActorPolicyValue =
  (typeof TRANSITION_ACTOR_POLICY_VALUES)[number];

/** 遷移を起動してよい実行者の方針。`trusted_collaborator` は信頼済みコラボレーターのみ。 */
export class TransitionActorPolicyVo extends ValueObject<TransitionActorPolicyValue> {
  protected validator(value: TransitionActorPolicyValue): boolean {
    return (TRANSITION_ACTOR_POLICY_VALUES as readonly string[]).includes(
      value,
    );
  }
}
