import type { DecisionItemDto } from "../dto/ClaudeResponseDto.ts";
import {
  DECISION_ITEM_CATEGORY_VALUES,
  type DecisionItemCategoryValue,
} from "../vo/index.ts";
import type { SupportedLocale } from "./Locale.ts";

export interface DecisionItemsText {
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

const ZH_CN: DecisionItemsText = {
  heading: "需要确认的事项",
  options: "选项",
  recommended: "✅ 推荐",
  recommendationReason: "推荐理由",
  categories: {
    spec_ambiguity: "规格的模糊之处",
    design_choice: "设计选择",
    risk: "潜在风险",
    scope: "目标范围",
  },
};

const ZH_TW: DecisionItemsText = {
  heading: "需要確認的事項",
  options: "選項",
  recommended: "✅ 推薦",
  recommendationReason: "推薦理由",
  categories: {
    spec_ambiguity: "規格的模糊之處",
    design_choice: "設計選擇",
    risk: "潛在風險",
    scope: "目標範圍",
  },
};

const ES: DecisionItemsText = {
  heading: "Puntos que requieren confirmación",
  options: "Opciones",
  recommended: "✅ Recomendado",
  recommendationReason: "Motivo de la recomendación",
  categories: {
    spec_ambiguity: "Ambigüedad de la especificación",
    design_choice: "Decisión de diseño",
    risk: "Riesgos potenciales",
    scope: "Alcance objetivo",
  },
};

const FR: DecisionItemsText = {
  heading: "Points nécessitant une confirmation",
  options: "Options",
  recommended: "✅ Recommandé",
  recommendationReason: "Raison de la recommandation",
  categories: {
    spec_ambiguity: "Ambiguïté de la spécification",
    design_choice: "Choix de conception",
    risk: "Risques potentiels",
    scope: "Périmètre ciblé",
  },
};

const DE: DecisionItemsText = {
  heading: "Zu bestätigende Punkte",
  options: "Optionen",
  recommended: "✅ Empfohlen",
  recommendationReason: "Begründung der Empfehlung",
  categories: {
    spec_ambiguity: "Unklarheit in der Spezifikation",
    design_choice: "Designentscheidung",
    risk: "Mögliche Risiken",
    scope: "Betroffener Umfang",
  },
};

const KO: DecisionItemsText = {
  heading: "확인이 필요한 사항",
  options: "선택지",
  recommended: "✅ 권장",
  recommendationReason: "권장 이유",
  categories: {
    spec_ambiguity: "사양의 모호함",
    design_choice: "설계 선택",
    risk: "발생 가능한 위험",
    scope: "대상 범위",
  },
};

const PT: DecisionItemsText = {
  heading: "Itens que exigem confirmação",
  options: "Opções",
  recommended: "✅ Recomendado",
  recommendationReason: "Motivo da recomendação",
  categories: {
    spec_ambiguity: "Ambiguidade da especificação",
    design_choice: "Decisão de design",
    risk: "Riscos potenciais",
    scope: "Escopo alvo",
  },
};

/** 全ロケールの判断コメント定型文言。未知のロケール値は en へフォールバックする。 */
export const DECISION_ITEMS_TEXT: Readonly<
  Record<SupportedLocale, DecisionItemsText>
> = {
  ja: JA,
  en: EN,
  "zh-CN": ZH_CN,
  "zh-TW": ZH_TW,
  es: ES,
  fr: FR,
  de: DE,
  ko: KO,
  pt: PT,
};

function textFor(locale: SupportedLocale): DecisionItemsText {
  return DECISION_ITEMS_TEXT[locale] ?? EN;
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
