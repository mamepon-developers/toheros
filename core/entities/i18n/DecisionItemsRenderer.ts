import type { DecisionItemDto } from "../dto/ClaudeResponseDto.ts";
import {
  DECISION_ITEM_CATEGORY_VALUES,
  type DecisionItemCategoryValue,
} from "../vo/index.ts";
import type { SupportedLocale } from "./Locale.ts";

interface DecisionItemsText {
  readonly heading: string;
  readonly options: string;
  readonly recommended: string;
  readonly recommendationReason: string;
  readonly categories: Readonly<Record<DecisionItemCategoryValue, string>>;
}

const JA: DecisionItemsText = {
  heading: "確認が必要な事項",
  options: "選択肢",
  recommended: "✅ 推奨",
  recommendationReason: "推奨理由",
  categories: {
    spec_ambiguity: "仕様の曖昧さ",
    design_choice: "設計の選択",
    risk: "考えうるリスク",
    scope: "対象となるスコープ",
  },
};

const EN: DecisionItemsText = {
  heading: "Items requiring confirmation",
  options: "Options",
  recommended: "✅ Recommended",
  recommendationReason: "Reason",
  categories: {
    spec_ambiguity: "Spec ambiguity",
    design_choice: "Design choice",
    risk: "Potential risks",
    scope: "Target scope",
  },
};

/** ja / en のみ用意し、それ以外のロケールは en へフォールバックする。 */
function textFor(locale: SupportedLocale): DecisionItemsText {
  return locale === "ja" ? JA : EN;
}

/**
 * 判断項目をカテゴリ見出し → 質問の箇条書き → 選択肢 → 推奨表示の Markdown にする。
 * 項目が無ければ空文字（呼び出し側が従来の `decision_reason` 表示へフォールバックする）。
 */
export function renderDecisionItems(
  items: readonly DecisionItemDto[],
  locale: SupportedLocale,
): string {
  if (items.length === 0) return "";
  const t = textFor(locale);
  const sections: string[] = [`**${t.heading}**`];
  for (const cat of DECISION_ITEM_CATEGORY_VALUES) {
    const inCat = items.filter((i) => i.category.getValue() === cat);
    if (inCat.length === 0) continue;
    const lines: string[] = [`#### ${t.categories[cat]}`, ""];
    for (const item of inCat) {
      lines.push(`- ${item.question.getValue()}`);
      lines.push(`  - ${t.options}:`);
      const rec = item.recommendedIndex?.getValue() ?? null;
      item.options.forEach((o, idx) => {
        const desc = o.description ? ` — ${o.description.getValue()}` : "";
        const mark = idx === rec ? ` ${t.recommended}` : "";
        lines.push(`    - ${o.label.getValue()}${desc}${mark}`);
      });
      const reason = item.recommendationReason?.getValue();
      if (rec !== null && reason) {
        lines.push(`  - ${t.recommendationReason}: ${reason}`);
      }
    }
    sections.push(lines.join("\n"));
  }
  return sections.join("\n\n");
}

/** 判断コメント本文。`needsDecision` が false なら空文字（コメントを出さない）。 */
export function renderDecisionComment(input: {
  readonly needsDecision: boolean;
  readonly reason: string;
  readonly items: readonly DecisionItemDto[];
  readonly locale: SupportedLocale;
}): string {
  if (!input.needsDecision) return "";
  const structured = renderDecisionItems(input.items, input.locale);
  return structured || input.reason;
}
