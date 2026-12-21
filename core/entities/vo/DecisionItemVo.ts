import { ValueObject } from "./ValueObject.ts";

/** 判断項目のカテゴリ（言語非依存の識別子）。 */
export const DECISION_ITEM_CATEGORY_VALUES = [
  "spec_ambiguity",
  "design_choice",
  "risk",
  "scope",
] as const;
export type DecisionItemCategoryValue =
  (typeof DECISION_ITEM_CATEGORY_VALUES)[number];

/** 仕様策定の判断項目カテゴリ区分 VO（仕様の曖昧さ／設計の選択／考えうるリスク／対象となるスコープ）。 */
export class DecisionItemCategoryVo extends ValueObject<DecisionItemCategoryValue> {
  static readonly SpecAmbiguity = new DecisionItemCategoryVo("spec_ambiguity");
  static readonly DesignChoice = new DecisionItemCategoryVo("design_choice");
  static readonly Risk = new DecisionItemCategoryVo("risk");
  static readonly Scope = new DecisionItemCategoryVo("scope");

  protected validator(value: DecisionItemCategoryValue): boolean {
    return (
      typeof value === "string" &&
      (DECISION_ITEM_CATEGORY_VALUES as readonly string[]).includes(value)
    );
  }

  override toString(): string {
    return String(this.value);
  }
}
