import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  CostDashboardResultDto,
  CostDashboardTotalsDto,
} from "../core/entities/dto/index.ts";
import {
  CountVo,
  FlagVo,
  IssueNumber,
  RateVo,
  TextVo,
  UsdCostVo,
} from "../core/entities/vo/index.ts";
import { CostDashboardRenderLogic } from "../src/logic/implement/CostDashboardRenderLogic.ts";

const logic = new CostDashboardRenderLogic();
const totals = (cost: number): CostDashboardTotalsDto => ({
  totalCostUsd: new UsdCostVo(cost),
  runCount: new CountVo(2),
  numTurns: new CountVo(5),
  inputTokens: new CountVo(100),
  outputTokens: new CountVo(50),
  cacheReadInputTokens: new CountVo(300),
  cacheCreationInputTokens: new CountVo(10),
  cacheReadRate: new RateVo(0.7),
});
const result: CostDashboardResultDto = {
  totals: totals(3),
  stages: [
    { stage: new TextVo("Spec"), totalCostUsd: new UsdCostVo(1) },
    { stage: new TextVo("Implement"), totalCostUsd: new UsdCostVo(2) },
  ],
  daily: [
    {
      date: new TextVo("2026-01-01"),
      totalCostUsd: new UsdCostVo(3),
      runCount: new CountVo(2),
    },
  ],
  projects: [
    {
      projectNumber: new IssueNumber(10),
      totals: totals(2),
      stages: [],
      issues: [{ issueNumber: new IssueNumber(11), totals: totals(1) }],
    },
  ],
  standaloneIssues: [{ issueNumber: new IssueNumber(20), totals: totals(1) }],
  projectAverageCostUsd: new UsdCostVo(2),
  issueAverageCostUsd: new UsdCostVo(1),
};
const empty: CostDashboardResultDto = {
  ...result,
  totals: { ...totals(0), runCount: new CountVo(0) },
  stages: [],
  daily: [],
  projects: [],
  standaloneIssues: [],
  projectAverageCostUsd: new UsdCostVo(0),
  issueAverageCostUsd: new UsdCostVo(0),
};

describe("CostDashboardRenderLogic", () => {
  it("主要セクションとダウンロードボタンを含み外部参照がない", () => {
    const html = logic.renderHtml(result);
    for (const id of ["kpis", "daily", "stages", "projects", "issues"])
      assert.ok(html.includes(`id="${id}"`), id);
    assert.ok(html.includes("<svg"));
    assert.ok(html.includes('id="dl-csv"') && html.includes('id="dl-json"'));
    assert.ok(html.includes('class="s"'));
    assert.ok(html.includes('class="c" data-parent="10"'));
    assert.ok(!/(src|href)=["']https?:/.test(html));
  });

  it("Issue タイトルをエスケープし script を閉じさせない", () => {
    const evil = `<script>alert("x")</script> & "q"`;
    const html = logic.renderHtml(
      result,
      new Map([
        [20, evil],
        [11, evil],
      ]),
    );
    assert.ok(!html.includes("<script>alert"));
    assert.ok(html.includes("&lt;script&gt;alert(&quot;x&quot;)"));
    assert.equal(html.match(/<\/script>/g)?.length, 2);
    assert.ok(!html.includes("</script>alert"));
  });

  it("CSV はカラム数が一致し特殊文字をクォートする", () => {
    const csv = logic.renderCsv(result, new Map([[20, 'a,"b"\nc']]));
    assert.ok(csv.includes('"a,""b""\nc"'));
    const header = csv.split("\r\n")[0].split(",").length;
    assert.equal(header, 12);
    const plain = logic.renderCsv(result).split("\r\n");
    assert.equal(plain.length, 4);
    for (const l of plain) assert.equal(l.split(",").length, header);
  });

  it("JSON は往復で等価", () => {
    const parsed = JSON.parse(logic.renderJson(result));
    assert.equal(parsed.totals.totalCostUsd, 3);
    assert.equal(parsed.projects[0].projectNumber, 10);
    assert.equal(JSON.stringify(parsed), logic.renderJson(result));
  });

  it("0 件でも壊れない", () => {
    const html = logic.renderHtml(empty);
    assert.ok(html.includes("</html>") && html.includes("<svg"));
    assert.equal(logic.renderCsv(empty).split("\r\n").length, 1);
    assert.doesNotThrow(() => JSON.parse(logic.renderJson(empty)));
  });

  it("5種の日次グラフ（旧日次コスト推移なし）・上部サマリKPI・2列スクロール表・Issueリンクを出力する", () => {
    const withAct: CostDashboardResultDto = {
      ...result,
      dailyActivity: [
        {
          date: new TextVo("2026-01-01"),
          totalCostUsd: new UsdCostVo(3),
          runCount: new CountVo(2),
          uncachedTokens: new CountVo(150),
          inputTokens: new CountVo(100),
          outputTokens: new CountVo(50),
          cachedTokens: new CountVo(310),
          cacheReadInputTokens: new CountVo(300),
          cacheCreationInputTokens: new CountVo(10),
          pullRequestCount: new CountVo(4),
          leafPullRequestCount: new CountVo(3),
          projectPullRequestCount: new CountVo(1),
          commitCount: new CountVo(5),
          additions: new CountVo(200),
          deletions: new CountVo(40),
          changedLines: new CountVo(240),
          prAiOnlyCount: new CountVo(1),
          prAiDevHumanReviewCount: new CountVo(1),
          prAiAndHumanDevCount: new CountVo(1),
          prHumanOnlyCount: new CountVo(1),
          stageDecomposeUsd: new UsdCostVo(0.5),
          stageSpecUsd: new UsdCostVo(0.5),
          stageImplementUsd: new UsdCostVo(1.5),
          stageReviewUsd: new UsdCostVo(0.5),
          stageReviseUsd: new UsdCostVo(0),
          stageOtherUsd: new UsdCostVo(0),
        },
      ],
      summary: {
        periodLabel: new TextVo("2026-01-01"),
        completedProjectCount: new CountVo(1),
        completedIssueCount: new CountVo(2),
        totalAdditions: new CountVo(290),
        totalDeletions: new CountVo(55),
        humanAdditions: new CountVo(90),
        humanDeletions: new CountVo(15),
        aiAdditions: new CountVo(200),
        aiDeletions: new CountVo(40),
        predictedRecordCount: new CountVo(1),
        usedAnthropicApi: new FlagVo(false),
        measuredTotals: totals(2),
      },
    };
    const html = logic.renderHtml(
      withAct,
      new Map([
        [10, "Proj"],
        [11, "Child"],
        [20, "Solo"],
      ]),
      "acme/widget",
    );
    assert.ok(!html.includes("<h2>日次コスト推移</h2>"));
    for (const id of [
      "daily",
      "chart-act-cost",
      "chart-act-tokens",
      "chart-pr-share",
      "stages",
    ]) {
      assert.ok(html.includes(`id="${id}"`), id);
    }
    const expectedKpiOrder = [
      "合計 (USD)",
      "総トークン数",
      "キャッシュヒット率",
      "Project 達成数（全て）",
      "Issue 消化数（全て）",
      "プラス差分（人間）",
      "行数マイナス差分（人間）",
      "プラス差分（AI）",
      "行数マイナス差分（AI）",
    ];
    const kpiSectionHtml =
      /<section id="kpis"[^>]*>([\s\S]*?)<\/section>/.exec(html)?.[1] ?? "";
    const renderedLabels = [
      ...kpiSectionHtml.matchAll(/<div class="kpi-lbl">([^<]+)<\/div>/g),
    ].map((m) => m[1]);
    assert.deepEqual(renderedLabels, expectedKpiOrder);
    for (const label of ["集計期間", "+90 行", "-15 行", "+200 行", "-40 行"]) {
      assert.ok(html.includes(label), label);
    }
    assert.ok(html.includes('class="tgrid"'));
    assert.ok(html.includes('class="tscroll"'));
    for (const n of [10, 11, 20]) {
      assert.ok(
        html.includes(`href="https://github.com/acme/widget/issues/${n}"`),
        `issue link #${n}`,
      );
    }
    assert.equal(html.match(/<\/script>/g)?.length, 2);
    const dataMatch = html.match(
      /<script id="data" type="application\/json">([\s\S]*?)<\/script>/,
    );
    assert.ok(dataMatch);
    const payload = JSON.parse(dataMatch[1]);
    assert.equal(payload.dailyActivity.length, 1);
    assert.equal(payload.dailyActivity[0].uncachedTokens, 150);
    assert.equal(payload.dailyActivity[0].cachedTokens, 310);
    assert.equal(payload.dailyActivity[0].stageImplementUsd, 1.5);
  });

  it("集計期間をタイトル横に表示し、コスト右隣の統合トークン図（別目盛り）・赤色変更行数・末尾日重なり防止・変更行数/コミット列・工程別リードタイム図・キャッシュヒット率図を出力する", () => {
    const rich: CostDashboardResultDto = {
      ...result,
      projects: [
        {
          projectNumber: new IssueNumber(10),
          totals: totals(2),
          stages: [],
          commitCount: new CountVo(3),
          additions: new CountVo(120),
          deletions: new CountVo(30),
          changedLines: new CountVo(150),
          issues: [
            {
              issueNumber: new IssueNumber(11),
              totals: totals(1),
              commitCount: new CountVo(2),
              additions: new CountVo(120),
              deletions: new CountVo(30),
              changedLines: new CountVo(150),
            },
          ],
        },
      ],
      standaloneIssues: [
        {
          issueNumber: new IssueNumber(20),
          totals: totals(1),
          commitCount: new CountVo(1),
          additions: new CountVo(45),
          deletions: new CountVo(5),
          changedLines: new CountVo(50),
        },
      ],
      dailyActivity: [
        {
          date: new TextVo("2026-01-01"),
          totalCostUsd: new UsdCostVo(3),
          runCount: new CountVo(2),
          uncachedTokens: new CountVo(150),
          inputTokens: new CountVo(100),
          outputTokens: new CountVo(50),
          cachedTokens: new CountVo(310),
          cacheReadInputTokens: new CountVo(300),
          cacheCreationInputTokens: new CountVo(10),
          pullRequestCount: new CountVo(2),
          leafPullRequestCount: new CountVo(2),
          projectPullRequestCount: new CountVo(0),
          commitCount: new CountVo(3),
          additions: new CountVo(165),
          deletions: new CountVo(35),
          changedLines: new CountVo(200),
          prAiOnlyCount: new CountVo(1),
          prAiDevHumanReviewCount: new CountVo(1),
          prAiAndHumanDevCount: new CountVo(0),
          prHumanOnlyCount: new CountVo(0),
          stageDecomposeSec: new CountVo(300),
          stageSpecSec: new CountVo(600),
          stageImplementSec: new CountVo(1200),
          stageReviewSec: new CountVo(900),
          stageReviseSec: new CountVo(300),
          stageOtherSec: new CountVo(0),
        },
      ],
      summary: {
        periodLabel: new TextVo("2026-01-01 〜 2026-01-01"),
        completedProjectCount: new CountVo(1),
        completedIssueCount: new CountVo(2),
        totalAdditions: new CountVo(165),
        totalDeletions: new CountVo(35),
        predictedRecordCount: new CountVo(0),
        usedAnthropicApi: new FlagVo(false),
        measuredTotals: totals(3),
      },
    };
    const html = logic.renderHtml(rich);
    // 1. 集計期間が Cost Dashboard (<h1>) の右横（.title-grp 内）に配置され、#kpis 内には無い
    assert.match(
      html,
      /<div class="title-grp"><h1>Cost Dashboard<\/h1><span id="period-badge"[^>]*><span class="period-lbl">集計期間<\/span>2026-01-01 〜 2026-01-01<\/span><\/div>/,
    );
    const kpiSection = /<section id="kpis"[^>]*>([\s\S]*?)<\/section>/.exec(
      html,
    )?.[1];
    assert.ok(kpiSection && !kpiSection.includes("集計期間"));

    // 2. AI コストの右隣に統合トークン消費グラフ (chart-act-tokens) が並び、別目盛り (maxUncached / maxCached) と赤色の変更行数 (--c-lines:#dc2626) を持つ
    assert.ok(
      html.includes(
        '<div id="chart-act-cost" class="ccard"></div><div id="chart-act-tokens" class="ccard"></div>',
      ),
    );
    assert.ok(html.includes("--c-lines:#dc2626"));
    assert.ok(html.includes("maxUncached=") && html.includes("maxCached="));
    // 末尾日 (i===n-1) の強制描画を廃止し renderDateTicks で重なりを防止している
    assert.ok(html.includes("function renderDateTicks("));
    assert.ok(!html.includes("i!==n-1"));

    // 3. Project と単体 Issue テーブルに変更行数・コミット列とデータが出力される
    assert.ok(
      html.includes('<th class="s">変更行数</th><th class="s">コミット</th>'),
    );
    assert.ok(html.includes('data-v="150">150<span class="diff-sub">'));
    assert.ok(html.includes('data-v="50">50<span class="diff-sub">'));
    assert.ok(html.includes('data-v="3">3</td>'));

    // 4. 工程別リードタイム図（割合 (100%) / 時間）と日次キャッシュヒット率図が含まれる
    assert.ok(html.includes('id="chart-stage-leadtime"'));
    assert.ok(html.includes("工程別リードタイム — 日次時間割合"));
    assert.ok(html.includes('id="chart-cache-hit"'));
    assert.ok(html.includes("日次キャッシュヒット率"));

    const dataMatch = html.match(
      /<script id="data" type="application\/json">([\s\S]*?)<\/script>/,
    );
    assert.ok(dataMatch);
    const payload = JSON.parse(dataMatch[1]);
    assert.equal(payload.dailyActivity[0].stageImplementSec, 1200);
    assert.equal(payload.dailyActivity[0].stageReviewSec, 900);
    // 5. ダウンロード用 JSON (payload.json) が改行・2スペースインデントで構造化されている
    assert.ok(payload.json.includes('\n  "totals": {\n    "totalCostUsd":'));
    assert.deepEqual(
      JSON.parse(payload.json),
      JSON.parse(logic.renderJson(rich)),
    );
  });

  it("日次キャッシュヒット率グラフには累計切替ボタンを表示しない（dailyOnly: true）", () => {
    const html = logic.renderHtml(result);
    assert.match(
      html,
      /mountComboChart\(\{\s*id:"chart-cache-hit",\s*title:"日次キャッシュヒット率",\s*dailyOnly:true,/,
    );
    assert.ok(
      html.includes(
        'var modeHtml=cfg.dailyOnly?"":\'<div class="tgrp"><button type="button" data-m="daily" class="tbtn on">日次</button><button type="button" data-m="cum" class="tbtn">累計</button></div>\';',
      ),
    );
    assert.doesNotMatch(
      html,
      /mountComboChart\(\{\s*id:"chart-act-(?:cost|tokens)",\s*title:"[^"]+",\s*dailyOnly:true/,
    );
  });

  it("データ基準トグル（推定補完込 / 実測ログのみ）用に Project平均・Issue平均・各テーブル行の実測メタデータを埋め込む", () => {
    const dual: CostDashboardResultDto = {
      ...result,
      projects: [
        {
          projectNumber: new IssueNumber(10),
          totals: totals(2),
          measuredTotals: totals(0.5),
          stages: [],
          issues: [
            {
              issueNumber: new IssueNumber(11),
              totals: totals(1.5),
              measuredTotals: totals(0.5),
            },
          ],
        },
      ],
      standaloneIssues: [
        {
          issueNumber: new IssueNumber(20),
          totals: totals(1),
          measuredTotals: totals(0.25),
        },
      ],
      summary: {
        periodLabel: new TextVo("2026-01-01"),
        completedProjectCount: new CountVo(1),
        completedIssueCount: new CountVo(2),
        totalAdditions: new CountVo(10),
        totalDeletions: new CountVo(5),
        predictedRecordCount: new CountVo(2),
        usedAnthropicApi: new FlagVo(false),
        measuredTotals: totals(0.75),
        measuredProjectAverageCostUsd: new UsdCostVo(0.5),
        measuredIssueAverageCostUsd: new UsdCostVo(0.375),
      },
    };
    const html = logic.renderHtml(dual);
    assert.ok(html.includes('id="top-kpi-cost"'));
    assert.ok(html.includes('id="top-kpi-tokens"'));
    assert.ok(html.includes('id="top-kpi-rate"'));
    assert.ok(!html.includes('id="top-kpi-proj-avg"'));
    assert.ok(!html.includes('id="top-kpi-issue-avg"'));
    assert.ok(html.includes('data-row="p:10"'));
    assert.ok(html.includes('data-row="o:10"'));
    assert.ok(html.includes('data-row="c:10:11"'));
    assert.ok(html.includes('data-row="s:20"'));
    const dataMatch = html.match(
      /<script id="data" type="application\/json">([\s\S]*?)<\/script>/,
    );
    assert.ok(dataMatch);
    const payload = JSON.parse(dataMatch[1]);
    assert.equal(payload.kpiMeta.measured.projAvg, 0.5);
    assert.equal(payload.kpiMeta.measured.issueAvg, 0.375);
    assert.equal(payload.tableMeta["p:10"][0], 2);
    assert.equal(payload.tableMeta["p:10"][4], 0.5);
    assert.equal(payload.tableMeta["s:20"][0], 1);
    assert.equal(payload.tableMeta["s:20"][4], 0.25);
  });
});
