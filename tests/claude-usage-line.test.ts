import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractEnvelopeUsageMetrics,
  formatClaudeUsageLine,
  parseClaudeUsageLine,
  resolveClaudeModelPricing,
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

  it("extractEnvelopeUsageMetrics: modelUsage の複数モデルトークンを合算し、Haiku 1/10 過小コストの公式単価補正・1hキャッシュ上振れ保持・未知モデル保持を行う", () => {
    // 1. Haiku 4.5 の CLI 1/10 単価ズレ補正 (0.001220815 -> 0.01220815)
    const haikuFixed = extractEnvelopeUsageMetrics({
      total_cost_usd: 0.001220815,
      num_turns: 1,
      duration_ms: 4224,
      usage: {
        input_tokens: 2,
        output_tokens: 920,
        cache_creation_input_tokens: 6033,
        cache_read_input_tokens: 649,
      },
      modelUsage: {
        "claude-haiku-4-5-20251001": {
          inputTokens: 2,
          outputTokens: 920,
          cacheCreationInputTokens: 6033,
          cacheReadInputTokens: 649,
          costUSD: 0.001220815,
        },
      },
    });
    assert.equal(haikuFixed.total_cost_usd, 0.01220815);
    assert.equal(haikuFixed.input_tokens, 2);
    assert.equal(haikuFixed.output_tokens, 920);
    assert.equal(haikuFixed.cache_creation_input_tokens, 6033);
    assert.equal(haikuFixed.cache_read_input_tokens, 649);

    // 2. Sonnet メイン + Haiku サブエージェントの複数モデル合算（envelope.usage に無いサブエージェント分を合算）
    const multi = extractEnvelopeUsageMetrics({
      total_cost_usd: 0.19,
      num_turns: 12,
      duration_ms: 45000,
      usage: {
        input_tokens: 20,
        output_tokens: 5000,
        cache_creation_input_tokens: 30000,
        cache_read_input_tokens: 400000,
      },
      modelUsage: {
        "claude-sonnet-4-6": {
          inputTokens: 20,
          outputTokens: 5000,
          cacheCreationInputTokens: 30000,
          cacheReadInputTokens: 400000,
          costUSD: 0.30756,
        },
        "claude-haiku-4-5-20251001": {
          inputTokens: 6,
          outputTokens: 1000,
          cacheCreationInputTokens: 10000,
          cacheReadInputTokens: 50000,
          // 理論値: (6*1 + 1000*5 + 10000*1.25 + 50000*0.1)/1e6 = 0.022506（CLI 報告 0.0022506 を補正）
          costUSD: 0.0022506,
        },
      },
    });
    assert.equal(multi.input_tokens, 26);
    assert.equal(multi.output_tokens, 6000);
    assert.equal(multi.cache_creation_input_tokens, 40000);
    assert.equal(multi.cache_read_input_tokens, 450000);
    assert.equal(multi.total_cost_usd, 0.330066);

    // 3. 1h キャッシュや WebSearch 課金等で CLI 報告値の方が高い場合・未知モデル・costUSD 省略（サブスク/OIDC）
    const higherAndUnknown = extractEnvelopeUsageMetrics({
      model_usage: {
        "claude-opus-4-6": {
          input_tokens: 10,
          output_tokens: 100,
          cache_creation: {
            ephemeral_5m_input_tokens: 1000,
            ephemeral_1h_input_tokens: 2000,
          },
          cache_read_input_tokens: 5000,
          cost_usd: 0.05, // 5m 理論値より高い実コストを保持
        },
        "claude-future-99": {
          inputTokens: 4,
          outputTokens: 50,
          costUSD: 0.12,
        },
      },
    });
    assert.equal(higherAndUnknown.input_tokens, 14);
    assert.equal(higherAndUnknown.output_tokens, 150);
    assert.equal(higherAndUnknown.cache_creation_input_tokens, 3000);
    assert.equal(higherAndUnknown.cache_read_input_tokens, 5000);
    assert.equal(higherAndUnknown.total_cost_usd, 0.17);
    assert.equal(resolveClaudeModelPricing("claude-future-99"), null);
    assert.equal(
      resolveClaudeModelPricing("claude-3-5-haiku-20241022")?.input,
      0.8,
    );
    assert.equal(
      resolveClaudeModelPricing("claude-opus-4-1-20250805")?.input,
      15,
    );
  });
});
