import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  emptyRevisionSummary,
  filterRevisionReplies,
  parseAcceptanceCheckOutput,
  parseProjectDecomposerOutput,
  parseReviewJudgeOutput,
  parseRevisionSummary,
  parseSpecWriterOutput,
  serializeRevisionSummary,
  unwrapParsed,
} from "../core/entities/dto/index.ts";

describe("parseSpecWriterOutput", () => {
  it("正常な応答を VO へ変換し欠落フィールドは null にする", () => {
    const r = unwrapParsed(
      parseSpecWriterOutput({ impact: "Low", needs_human_decision: true }),
    );
    assert.equal(r.impact?.getValue(), "Low");
    assert.equal(r.severity, null);
    assert.equal(r.needsHumanDecision.getValue(), true);
  });
  it("非オブジェクト・型違いを拒否する", () => {
    for (const bad of [
      null,
      "x",
      [],
      { impact: 1 },
      { needs_human_decision: "yes" },
    ]) {
      assert.equal(
        parseSpecWriterOutput(bad).success,
        false,
        JSON.stringify(bad),
      );
    }
  });
});

describe("parseSpecWriterOutput decision_items", () => {
  const opts = [
    { label: "A", description: "a案" },
    { label: "B", description: "b案" },
  ];
  it("2 カテゴリ・3 質問の構造をそのままパースする", () => {
    const r = unwrapParsed(
      parseSpecWriterOutput({
        needs_human_decision: true,
        decision_reason: "理由",
        decision_items: [
          {
            category: "spec_ambiguity",
            question: "Q1",
            options: opts,
            recommendation: 1,
            recommendation_reason: "R1",
          },
          {
            category: "設計の選択",
            question: "Q2",
            options: opts,
            recommendation: "A",
            recommendation_reason: "R2",
          },
          {
            category: "design_choice",
            question: "Q3",
            options: opts,
            recommendation: 0,
          },
        ],
      }),
    );
    assert.equal(r.needsHumanDecision.getValue(), true);
    assert.equal(r.decisionReason?.getValue(), "理由");
    assert.deepEqual(
      r.decisionItems.map((i) => i.category.getValue()),
      ["spec_ambiguity", "design_choice", "design_choice"],
    );
    assert.deepEqual(
      r.decisionItems.map((i) => i.recommendedIndex?.getValue()),
      [1, 0, 0],
    );
    assert.equal(r.decisionItems[0]?.options[1]?.label.getValue(), "B");
    assert.equal(
      r.decisionItems[0]?.options[1]?.description?.getValue(),
      "b案",
    );
    assert.equal(r.decisionItems[0]?.recommendationReason?.getValue(), "R1");
    assert.equal(r.decisionItems[2]?.recommendationReason, null);
  });
  it("decision_items なし・空・配列以外でも従来どおり成功し空配列になる", () => {
    for (const extra of [{}, { decision_items: [] }, { decision_items: "x" }]) {
      const r = unwrapParsed(
        parseSpecWriterOutput({
          needs_human_decision: true,
          decision_reason: "r",
          ...extra,
        }),
      );
      assert.deepEqual(r.decisionItems, []);
      assert.equal(r.decisionReason?.getValue(), "r");
    }
  });
  it("推奨が未指定・範囲外・不一致なら推奨なしとして扱う", () => {
    const r = unwrapParsed(
      parseSpecWriterOutput({
        decision_items: [
          { category: "risk", question: "Q", options: opts },
          { category: "risk", question: "Q", options: opts, recommendation: 2 },
          {
            category: "risk",
            question: "Q",
            options: opts,
            recommendation: -1,
          },
          {
            category: "risk",
            question: "Q",
            options: opts,
            recommendation: "Z",
          },
        ],
      }),
    );
    assert.equal(r.decisionItems.length, 4);
    for (const i of r.decisionItems) assert.equal(i.recommendedIndex, null);
  });
  it("未知カテゴリ・必須欠落の要素は除外し他は残す", () => {
    const r = unwrapParsed(
      parseSpecWriterOutput({
        decision_items: [
          { category: "unknown", question: "Q", options: opts },
          { category: "scope", question: "", options: opts },
          { category: "scope", question: "Q", options: [] },
          { category: "scope", question: "Q", options: [{ label: 1 }, "x"] },
          "bad",
          { category: "scope", question: "OK", options: [...opts, null] },
        ],
      }),
    );
    assert.equal(r.decisionItems.length, 1);
    assert.equal(r.decisionItems[0]?.question.getValue(), "OK");
    assert.equal(r.decisionItems[0]?.options.length, 2);
  });
});

describe("parseProjectDecomposerOutput", () => {
  it("タスクと depends_on を変換する", () => {
    const r = unwrapParsed(
      parseProjectDecomposerOutput({
        tasks: [{ title: "A", depends_on: [1, "2"], ai_eligible: true }],
      }),
    );
    assert.equal(r.tasks[0]?.dependsOn[1]?.getValue(), "2");
    assert.equal(r.tasks[0]?.aiEligible?.getValue(), true);
    assert.equal(r.needsHumanDecision.getValue(), false);
  });
  it("不正な tasks / タスク項目を拒否する", () => {
    for (const bad of [
      { tasks: "x" },
      { tasks: [1] },
      { tasks: [{ title: 3 }] },
      { tasks: [{ title: "a", depends_on: [{}] }] },
      { decision_reason: 1 },
    ]) {
      assert.equal(
        parseProjectDecomposerOutput(bad).success,
        false,
        JSON.stringify(bad),
      );
    }
  });
});

describe("parseAcceptanceCheckOutput", () => {
  it("整数以外を除外し欠落は空配列にする", () => {
    const r = unwrapParsed(
      parseAcceptanceCheckOutput({ verified_indices: [0, 1.5, "a", 2] }),
    );
    assert.deepEqual(
      r.verifiedIndices.map((n) => n.getValue()),
      [0, 2],
    );
    assert.equal(r.unmetRequiredIndices.length, 0);
  });
  it("配列以外を拒否する", () => {
    assert.equal(
      parseAcceptanceCheckOutput({ verified_indices: "0" }).success,
      false,
    );
    assert.equal(parseAcceptanceCheckOutput(null).success, false);
  });
});

describe("parseRevisionSummary / filterRevisionReplies", () => {
  it("不正な返信を除外し、許可 ID のみ重複なしで残す", () => {
    const parsed = unwrapParsed(
      parseRevisionSummary({
        summary: "done",
        replies: [
          { comment_id: 1, reply: " ok " },
          { comment_id: 1, reply: "dup" },
          { comment_id: 2, reply: "no" },
          { comment_id: "3", reply: "bad" },
          { comment_id: 4, reply: "  " },
        ],
      }),
    );
    assert.equal(parsed.replies.length, 3);
    const f = filterRevisionReplies(parsed, [1]);
    assert.equal(f.summary.getValue(), "done");
    assert.deepEqual(
      f.replies.map((r) => [r.commentId.getValue(), r.reply.getValue()]),
      [[1, "ok"]],
    );
  });
  it("型違いを拒否し、シリアライズが往復できる", () => {
    assert.equal(parseRevisionSummary({ summary: 1 }).success, false);
    assert.equal(parseRevisionSummary({ replies: {} }).success, false);
    const rt = unwrapParsed(
      parseRevisionSummary(
        serializeRevisionSummary(
          unwrapParsed(
            parseRevisionSummary({
              summary: "s",
              replies: [{ comment_id: 5, reply: "r" }],
            }),
          ),
        ),
      ),
    );
    assert.equal(rt.replies[0]?.commentId.getValue(), 5);
    assert.equal(emptyRevisionSummary().summary.getValue(), "");
  });
});

describe("parseReviewJudgeOutput", () => {
  it("正常系と欠落フィールド", () => {
    const r = unwrapParsed(
      parseReviewJudgeOutput({
        impact: "Low",
        spec_aligned: false,
        reason: "r",
      }),
    );
    assert.equal(r.specAligned?.getValue(), false);
    assert.equal(r.severity, null);
    assert.equal(r.reason?.getValue(), "r");
  });
  it("型違いを拒否する", () => {
    for (const bad of [undefined, { spec_aligned: "true" }, { severity: 2 }]) {
      assert.equal(parseReviewJudgeOutput(bad).success, false);
    }
  });
});

describe("unwrapParsed", () => {
  it("失敗結果は例外にする", () => {
    assert.throws(() => unwrapParsed(parseSpecWriterOutput(null)));
  });
});
