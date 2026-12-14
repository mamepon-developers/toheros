import { ValueObject } from "./ValueObject.ts";

export const EVALUATE_GATE_VERDICTS = ["approve", "reject", "wait"] as const;
export type EvaluateGateVerdict = (typeof EVALUATE_GATE_VERDICTS)[number];

/** review-gate Think で Claude が返す verdict（`"approve" | "reject" | "wait"`）。 */
export class EvaluateGateVerdictVo extends ValueObject<EvaluateGateVerdict> {
  protected validator(value: EvaluateGateVerdict): boolean {
    return (
      typeof value === "string" &&
      (EVALUATE_GATE_VERDICTS as readonly string[]).includes(value)
    );
  }
}
