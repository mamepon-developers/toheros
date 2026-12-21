import { ValueObject } from "./ValueObject.ts";

export const TASK_CATEGORY_VALUES = [
  "docs",
  "test-only",
  "refactor",
  "feature",
] as const;
export type TaskCategoryValue = (typeof TASK_CATEGORY_VALUES)[number];

export const EXECUTION_PROFILE_TIER_VALUES = [
  "light",
  "standard",
  "high",
] as const;
export type ExecutionProfileTierValue =
  (typeof EXECUTION_PROFILE_TIER_VALUES)[number];

/** Decide ゲートが分類する変更タスク種別 VO（`docs` / `test-only` / `refactor` / `feature`）。 */
export class TaskCategoryVo extends ValueObject<TaskCategoryValue> {
  static readonly Docs = new TaskCategoryVo("docs");
  static readonly TestOnly = new TaskCategoryVo("test-only");
  static readonly Refactor = new TaskCategoryVo("refactor");
  static readonly Feature = new TaskCategoryVo("feature");

  static parse(raw: unknown): TaskCategoryVo | null {
    if (typeof raw !== "string") return null;
    const normalized = raw.trim().toLowerCase();
    switch (normalized) {
      case "docs":
        return TaskCategoryVo.Docs;
      case "test-only":
        return TaskCategoryVo.TestOnly;
      case "refactor":
        return TaskCategoryVo.Refactor;
      case "feature":
        return TaskCategoryVo.Feature;
      default:
        return null;
    }
  }

  protected validator(value: TaskCategoryValue): boolean {
    return (
      typeof value === "string" &&
      (TASK_CATEGORY_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}

/** Think / README 翻訳エージェントの動的実行プロファイル区分 VO（`light` / `standard` / `high`）。 */
export class ExecutionProfileTierVo extends ValueObject<ExecutionProfileTierValue> {
  static readonly Light = new ExecutionProfileTierVo("light");
  static readonly Standard = new ExecutionProfileTierVo("standard");
  static readonly High = new ExecutionProfileTierVo("high");

  static parse(raw: unknown): ExecutionProfileTierVo | null {
    if (typeof raw !== "string") return null;
    const normalized = raw.trim().toLowerCase();
    switch (normalized) {
      case "light":
        return ExecutionProfileTierVo.Light;
      case "standard":
        return ExecutionProfileTierVo.Standard;
      case "high":
        return ExecutionProfileTierVo.High;
      default:
        return null;
    }
  }

  protected validator(value: ExecutionProfileTierValue): boolean {
    return (
      typeof value === "string" &&
      (EXECUTION_PROFILE_TIER_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return typeof this.value === "string" ? this.value : String(this.value);
  }
}
