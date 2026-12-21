import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseSpecWriterOutput,
  unwrapParsed,
} from "../core/entities/dto/ClaudeResponseDto.ts";
import {
  renderDecisionComment,
  renderDecisionItems,
} from "../core/entities/i18n/DecisionItemsRenderer.ts";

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
    const md = renderDecisionItems(items, "de");
    assert.ok(md.includes("#### Spec ambiguity"));
    assert.ok(md.includes("✅ Recommended"));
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
