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
