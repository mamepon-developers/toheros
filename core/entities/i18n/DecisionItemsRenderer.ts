import {
  DEFAULT_AI_LABEL,
  LABEL_HUMAN_DECISION_REQUIRED,
} from "../constants/LabelsConst.ts";
import { HUMAN_DECISION_COMMENT_MARKER } from "../constants/WorkflowDefaultsConst.ts";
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
  readonly unifiedHeader: (statusLabel: string) => string;
  readonly categoryPrefix: string;
  readonly targetPrPrefix: string;
  readonly resumeGuide: (
    humanDecisionLabel: string,
    aiLabel: string,
    resumeStatusLabel: string,
  ) => string;
  readonly prSectionIntegrationPrefix: string;
  readonly prSectionIntegrationPending: string;
  readonly prSectionChildHeading: string;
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
  unifiedHeader: (s) => `⏸️ **人間の判断が必要です（Status: \`${s}\`）**`,
  categoryPrefix: "区分",
  targetPrPrefix: "対象 Pull Request",
  resumeGuide: (h, ai, st) =>
    `> 💡 **再開手順**: コメント欄に回答・方針を追記し、\`${h}\` ラベルを外したうえで \`${ai}\`（および再開時は \`${st}\`）ラベルを付与してください。`,
  prSectionIntegrationPrefix: "統合 PR",
  prSectionIntegrationPending:
    "未作成（全子 Issue が `Release` に到達した時点で自動作成されます）",
  prSectionChildHeading: "子 Issue PR",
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
  unifiedHeader: (s) => `⏸️ **Human decision required (Status: \`${s}\`)**`,
  categoryPrefix: "Category",
  targetPrPrefix: "Target Pull Request",
  resumeGuide: (h, ai, st) =>
    `> 💡 **How to resume**: Reply in a comment, remove the \`${h}\` label, and re-apply \`${ai}\` (along with \`${st}\` when resuming).`,
  prSectionIntegrationPrefix: "Integration PR",
  prSectionIntegrationPending:
    "Pending (created automatically once all sub-issues reach `Release`)",
  prSectionChildHeading: "Sub-issue PRs",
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
  unifiedHeader: (s) => `⏸️ **需要人工判断（Status: \`${s}\`）**`,
  categoryPrefix: "类别",
  targetPrPrefix: "目标 Pull Request",
  resumeGuide: (h, ai, st) =>
    `> 💡 **恢复步骤**: 请在评论中补充说明，移除 \`${h}\` 标签后重新添加 \`${ai}\`（及恢复时的 \`${st}\`）标签。`,
  prSectionIntegrationPrefix: "集成 PR",
  prSectionIntegrationPending:
    "未创建（所有子 Issue 到达 `Release` 后自动创建）",
  prSectionChildHeading: "子 Issue PR",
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
  unifiedHeader: (s) => `⏸️ **需要人工判斷（Status: \`${s}\`）**`,
  categoryPrefix: "類別",
  targetPrPrefix: "目標 Pull Request",
  resumeGuide: (h, ai, st) =>
    `> 💡 **恢復步驟**: 請在留言中補充方針，移除 \`${h}\` 標籤後重新加上 \`${ai}\`（及恢復時的 \`${st}\`）標籤。`,
  prSectionIntegrationPrefix: "整合 PR",
  prSectionIntegrationPending:
    "未建立（所有子 Issue 到達 `Release` 後自動建立）",
  prSectionChildHeading: "子 Issue PR",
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
  unifiedHeader: (s) => `⏸️ **Se requiere decisión humana (Status: \`${s}\`)**`,
  categoryPrefix: "Categoría",
  targetPrPrefix: "Pull Request objetivo",
  resumeGuide: (h, ai, st) =>
    `> 💡 **Cómo reanudar**: Responda en un comentario, quite la etiqueta \`${h}\` y vuelva a añadir \`${ai}\` (y \`${st}\` al reanudar).`,
  prSectionIntegrationPrefix: "PR de integración",
  prSectionIntegrationPending:
    "Pendiente (se creará automáticamente cuando todos los sub-issues lleguen a `Release`)",
  prSectionChildHeading: "PRs de sub-issues",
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
  unifiedHeader: (s) => `⏸️ **Décision humaine requise (Status: \`${s}\`)**`,
  categoryPrefix: "Catégorie",
  targetPrPrefix: "Pull Request cible",
  resumeGuide: (h, ai, st) =>
    `> 💡 **Pour reprendre**: Répondez en commentaire, retirez le label \`${h}\` puis réappliquez \`${ai}\` (et \`${st}\` à la reprise).`,
  prSectionIntegrationPrefix: "PR d'intégration",
  prSectionIntegrationPending:
    "En attente (créée automatiquement lorsque tous les sous-issues atteignent `Release`)",
  prSectionChildHeading: "PRs des sous-issues",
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
  unifiedHeader: (s) =>
    `⏸️ **Menschliche Entscheidung erforderlich (Status: \`${s}\`)**`,
  categoryPrefix: "Kategorie",
  targetPrPrefix: "Ziel-Pull-Request",
  resumeGuide: (h, ai, st) =>
    `> 💡 **Zum Fortsetzen**: Antworten Sie per Kommentar, entfernen Sie das Label \`${h}\` und fügen Sie \`${ai}\` (sowie \`${st}\`) wieder hinzu.`,
  prSectionIntegrationPrefix: "Integrations-PR",
  prSectionIntegrationPending:
    "Ausstehend (wird automatisch erstellt, sobald alle Sub-Issues `Release` erreichen)",
  prSectionChildHeading: "Sub-Issue-PRs",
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
  unifiedHeader: (s) => `⏸️ **사람의 판단이 필요합니다 (Status: \`${s}\`)**`,
  categoryPrefix: "구분",
  targetPrPrefix: "대상 Pull Request",
  resumeGuide: (h, ai, st) =>
    `> 💡 **재개 방법**: 댓글로 답변을 남긴 뒤 \`${h}\` 라벨을 제거하고 \`${ai}\`(및 재개 시 \`${st}\`) 라벨을 다시 부여해 주세요.`,
  prSectionIntegrationPrefix: "통합 PR",
  prSectionIntegrationPending:
    "미생성 (모든 하위 Issue가 `Release`에 도달하면 자동 생성됩니다)",
  prSectionChildHeading: "하위 Issue PR",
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
  unifiedHeader: (s) => `⏸️ **Decisão humana necessária (Status: \`${s}\`)**`,
  categoryPrefix: "Categoria",
  targetPrPrefix: "Pull Request alvo",
  resumeGuide: (h, ai, st) =>
    `> 💡 **Como retomar**: Responda em um comentário, remova o rótulo \`${h}\` e reaplique \`${ai}\` (e \`${st}\` ao retomar).`,
  prSectionIntegrationPrefix: "PR de integração",
  prSectionIntegrationPending:
    "Pendente (criado automaticamente quando todas as sub-issues atingirem `Release`)",
  prSectionChildHeading: "PRs de sub-issues",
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

export function getDecisionItemsText(
  locale: SupportedLocale,
): DecisionItemsText {
  return textFor(locale);
}

/**
 * 全ステージ共通の人間判断依頼コメントを生成する。
 * `<!-- toheros:human-decision -->` マーカー・統一見出し・カテゴリ・理由・選択肢＋推奨案・再開手順を 1 つに整形する。
 */
export function renderUnifiedHumanDecisionComment(input: {
  readonly locale: SupportedLocale;
  readonly reason: string;
  readonly statusLabel?: string;
  readonly categoryLabel?: string | null;
  readonly pullRequestNumber?: number | null;
  readonly decisionItems?: readonly DecisionItemDto[];
  readonly humanDecisionLabel?: string;
  readonly aiLabel?: string;
  readonly resumeStatusLabel?: string;
}): string {
  const t = textFor(input.locale),
    statusLabel = input.statusLabel?.trim() || "Wait",
    metaLines: string[] = [];
  if (input.categoryLabel?.trim()) {
    metaLines.push(`- **${t.categoryPrefix}**: ${input.categoryLabel.trim()}`);
  }
  if (
    typeof input.pullRequestNumber === "number" &&
    Number.isSafeInteger(input.pullRequestNumber) &&
    input.pullRequestNumber > 0
  ) {
    metaLines.push(`- **${t.targetPrPrefix}**: #${input.pullRequestNumber}`);
  }
  const structured = renderDecisionItems(
      input.decisionItems ?? [],
      input.locale,
    ),
    trimmedReason = input.reason.trim(),
    guide = t.resumeGuide(
      input.humanDecisionLabel?.trim() || LABEL_HUMAN_DECISION_REQUIRED,
      input.aiLabel?.trim() || DEFAULT_AI_LABEL,
      input.resumeStatusLabel?.trim() || "status:ready",
    );
  return [
    HUMAN_DECISION_COMMENT_MARKER,
    t.unifiedHeader(statusLabel),
    ...(metaLines.length > 0 ? [metaLines.join("\n")] : []),
    ...(trimmedReason ? [trimmedReason] : []),
    ...(structured ? [structured] : []),
    guide,
  ].join("\n\n");
}
