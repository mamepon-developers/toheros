import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatClaudeUsageLine,
  parseClaudeUsageLine,
} from "../core/entities/utility/ClaudeUsageLine.ts";
import {
  IssueNumber,
  PullRequestNumber,
  TextVo,
} from "../core/entities/vo/index.ts";

const metrics = {
  total_cost_usd: 0.12,
  num_turns: 3,
  duration_ms: 4500,
  input_tokens: 10,
  output_tokens: 20,
};

describe("ClaudeUsageLine", () => {
  it("コンテキスト・model・effort 未指定なら現行形式と完全一致する", () => {
    assert.equal(
      formatClaudeUsageLine({ label: "implement.md", metrics }),
      "[claude-usage] prompt=implement.md total_cost_usd=0.12 num_turns=3 duration_ms=4500 input_tokens=10 output_tokens=20",
    );
  });

  it("新形式は存在する項目のみ末尾側に追加する", () => {
    const line = formatClaudeUsageLine({
      label: "p.md",
      metrics: { num_turns: 1 },
      model: "opus",
      context: {
        stage: new TextVo("Review"),
        pullRequestNumber: new PullRequestNumber(7),
      },
    });
    assert.equal(
      line,
      "[claude-usage] prompt=p.md num_turns=1 stage=Review model=opus pr=7",
    );
  });

  it("往復変換できる", () => {
    const line = formatClaudeUsageLine({
      label: "p.md",
      metrics,
      model: "opus",
      effort: "high",
      context: {
        stage: new TextVo("Implement"),
        issueNumber: new IssueNumber(12),
        parentIssueNumber: new IssueNumber(3),
        pullRequestNumber: new PullRequestNumber(9),
      },
    });
    const r = parseClaudeUsageLine(line);
    assert.ok(r);
    assert.equal(r.prompt.getValue(), "p.md");
    assert.equal(r.totalCostUsd?.getValue(), 0.12);
    assert.equal(r.outputTokens?.getValue(), 20);
    assert.equal(r.stage?.getValue(), "Implement");
    assert.equal(r.model?.getValue(), "opus");
    assert.equal(r.effort?.getValue(), "high");
    assert.equal(r.issueNumber?.getValue(), 12);
    assert.equal(r.parentIssueNumber?.getValue(), 3);
    assert.equal(r.pullRequestNumber?.getValue(), 9);
  });

  it("旧形式では issue などが undefined になる", () => {
    const r = parseClaudeUsageLine(
      "[claude-usage] prompt=a.md total_cost_usd=1 num_turns=2",
    );
    assert.ok(r);
    assert.equal(r.numTurns?.getValue(), 2);
    assert.equal(r.issueNumber, undefined);
    assert.equal(r.stage, undefined);
    assert.equal(r.pullRequestNumber, undefined);
  });

  it("タイムスタンプ接頭辞付きの行も読める", () => {
    const r = parseClaudeUsageLine(
      "2026-01-02T03:04:05.1234567Z [claude-usage] prompt=a.md issue=5",
    );
    assert.equal(r?.issueNumber?.getValue(), 5);
  });

  it("不正行・空行・非数値は例外なくスキップする", () => {
    assert.equal(parseClaudeUsageLine(""), null);
    assert.equal(parseClaudeUsageLine("hello"), null);
    assert.equal(parseClaudeUsageLine("[claude-usage]"), null);
    assert.equal(parseClaudeUsageLine("[claude-usage] num_turns=1"), null);
    const r = parseClaudeUsageLine(
      "[claude-usage] prompt=a.md num_turns=abc issue=x pr=-1",
    );
    assert.ok(r);
    assert.equal(r.numTurns, undefined);
    assert.equal(r.issueNumber, undefined);
    assert.equal(r.pullRequestNumber, undefined);
  });
});
