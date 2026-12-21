import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseSpecWriterOutput,
  unwrapParsed,
} from "../core/entities/dto/ClaudeResponseDto.ts";
import {
  DECISION_ITEMS_TEXT,
  renderDecisionComment,
  renderDecisionItems,
} from "../core/entities/i18n/DecisionItemsRenderer.ts";
import {
  resolveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "../core/entities/i18n/Locale.ts";
import { DECISION_ITEM_CATEGORY_VALUES } from "../core/entities/vo/index.ts";

const opt = (label: string) => ({ label, description: "説明" });
const item = (category: string, q: string, rec?: number) => ({
  category,
  question: q,
  options: [opt("A"), opt("B")],
  ...(rec === undefined
    ? {}
    : { recommendation: rec, recommendation_reason: "理由です" }),
});

function parse(items: unknown[]) {
  return unwrapParsed(
    parseSpecWriterOutput({
      needs_human_decision: true,
      decision_items: items,
    }),
  ).decisionItems;
}

describe("renderDecisionItems", () => {
  const items = parse([
    item("spec_ambiguity", "Q1", 0),
    item("spec_ambiguity", "Q2", 1),
    item("design_choice", "Q3", 0),
  ]);

  it("2カテゴリ・3質問・推奨印3つを描画する", () => {
    const md = renderDecisionItems(items, "ja");
    assert.equal(md.match(/^#### /gm)?.length, 2);
    assert.equal(md.match(/^- Q/gm)?.length, 3);
    assert.equal(md.match(/✅ 推奨/g)?.length, 3);
    assert.equal(md.match(/推奨理由: 理由です/g)?.length, 3);
    assert.ok(md.includes("#### 仕様の曖昧さ"));
  });

  it("未対応ロケールは en にフォールバックする", () => {
    const md = renderDecisionItems(items, "xx" as SupportedLocale);
    assert.ok(md.includes("#### Spec ambiguity"));
    assert.ok(md.includes("✅ Recommended"));
  });

  it("追加7ロケールはそれぞれの言語で描画する", () => {
    const expected: Record<string, [string, string]> = {
      "zh-CN": ["#### 规格的模糊之处", "✅ 推荐"],
      "zh-TW": ["#### 規格的模糊之處", "✅ 推薦"],
      es: ["#### Ambigüedad de la especificación", "✅ Recomendado"],
      fr: ["#### Ambiguïté de la spécification", "✅ Recommandé"],
      de: ["#### Unklarheit in der Spezifikation", "✅ Empfohlen"],
      ko: ["#### 사양의 모호함", "✅ 권장"],
      pt: ["#### Ambiguidade da especificação", "✅ Recomendado"],
    };
    for (const [loc, [cat, rec]] of Object.entries(expected)) {
      const md = renderDecisionItems(items, loc as SupportedLocale);
      assert.ok(md.includes(cat), loc);
      assert.ok(md.includes(rec), loc);
    }
  });

  it("別名ロケールは正規ロケールの文言で解決される", () => {
    const loc = resolveLocale("zh_tw");
    assert.equal(loc, "zh-TW");
    assert.ok(renderDecisionItems(items, loc).includes("#### 規格的模糊之處"));
    assert.equal(resolveLocale(undefined, "Korean"), "ko");
  });

  it("9ロケールすべてで文言キーに過不足がない", () => {
    const keys = (o: object) => Object.keys(o).sort();
    assert.deepEqual(keys(DECISION_ITEMS_TEXT), [...SUPPORTED_LOCALES].sort());
    const base = DECISION_ITEMS_TEXT.en;
    for (const loc of SUPPORTED_LOCALES) {
      const t = DECISION_ITEMS_TEXT[loc];
      assert.deepEqual(keys(t), keys(base), loc);
      assert.deepEqual(
        keys(t.categories),
        [...DECISION_ITEM_CATEGORY_VALUES].sort(),
        loc,
      );
      for (const v of [
        t.heading,
        t.options,
        t.recommended,
        t.recommendationReason,
        ...Object.values(t.categories),
      ]) {
        assert.ok(v.trim().length > 0, loc);
      }
    }
  });

  it("推奨未指定は推奨印なしで描画する", () => {
    const md = renderDecisionItems(parse([item("risk", "Q")]), "en");
    assert.ok(md.includes("- Q"));
    assert.ok(!md.includes("Recommended"));
  });

  it("項目なしは空文字", () => {
    assert.equal(renderDecisionItems([], "ja"), "");
  });
});

describe("renderDecisionComment", () => {
  it("decision_items が無ければ decision_reason にフォールバックする", () => {
    assert.equal(
      renderDecisionComment({
        needsDecision: true,
        reason: "従来理由",
        items: [],
        locale: "ja",
      }),
      "従来理由",
    );
  });

  it("needs_human_decision false ならコメントを出さない", () => {
    assert.equal(
      renderDecisionComment({
        needsDecision: false,
        reason: "x",
        items: parse([item("risk", "Q", 0)]),
        locale: "ja",
      }),
      "",
    );
  });
});
