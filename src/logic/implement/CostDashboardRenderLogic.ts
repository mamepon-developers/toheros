import { injectable } from "inversify";
import type {
  CostDashboardDailyActivityDto,
  CostDashboardIssueDto,
  CostDashboardProjectDto,
  CostDashboardResultDto,
  CostDashboardTotalsDto,
} from "../../../core/entities/dto/index.ts";
import { stringifyWithVo } from "../../../core/entities/vo/index.ts";
import type {
  CostDashboardTitles,
  ICostDashboardRenderLogic,
} from "../interfaces/ICostDashboardRenderLogic.ts";
import {
  COST_DASHBOARD_SCRIPT,
  COST_DASHBOARD_STYLE,
} from "./CostDashboardClientAssets.ts";

const CSV_HEADER = [
  "kind",
  "project",
  "issue",
  "title",
  "cost_usd",
  "runs",
  "turns",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_creation_tokens",
  "cache_read_rate",
] as const;

interface TableRowMetrics {
  readonly cost: number;
  readonly add: number;
  readonly del: number;
  readonly lines: number;
  readonly commits: number;
  readonly runs: number;
  readonly turns: number;
  readonly tokens: number;
}

const ZERO_ROW_METRICS: TableRowMetrics = {
  cost: 0,
  add: 0,
  del: 0,
  lines: 0,
  commits: 0,
  runs: 0,
  turns: 0,
  tokens: 0,
};

const ZERO_DAILY_EXTRA = {
  uncachedTokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  cachedTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
  pullRequestCount: 0,
  leafPullRequestCount: 0,
  projectPullRequestCount: 0,
  commitCount: 0,
  additions: 0,
  deletions: 0,
  changedLines: 0,
  prAiOnlyCount: 0,
  prAiDevHumanReviewCount: 0,
  prAiAndHumanDevCount: 0,
  prHumanOnlyCount: 0,
  stageDecomposeUsd: 0,
  stageSpecUsd: 0,
  stageImplementUsd: 0,
  stageReviewUsd: 0,
  stageReviseUsd: 0,
  stageOtherUsd: 0,
  stageDecomposeSec: 0,
  stageSpecSec: 0,
  stageImplementSec: 0,
  stageReviewSec: 0,
  stageReviseSec: 0,
  stageOtherSec: 0,
} as const;

@injectable()
export class CostDashboardRenderLogic implements ICostDashboardRenderLogic {
  renderJson(result: CostDashboardResultDto): string {
    return stringifyWithVo(result);
  }

  renderCsv(
    result: CostDashboardResultDto,
    titles?: CostDashboardTitles,
  ): string {
    const rows: (string | number)[][] = [];
    const add = (
      kind: string,
      project: number | "",
      issue: number | "",
      t: CostDashboardTotalsDto,
    ) =>
      rows.push([
        kind,
        project,
        issue,
        issue === "" ? "" : (titles?.get(issue) ?? ""),
        ...this.totalsCells(t),
      ]);
    for (const p of result.projects) {
      const pn = p.projectNumber.getValue();
      add("project", pn, "", p.totals);
      for (const i of p.issues) {
        add("child", pn, i.issueNumber.getValue(), i.totals);
      }
    }
    for (const i of result.standaloneIssues) {
      add("standalone", "", i.issueNumber.getValue(), i.totals);
    }
    return [CSV_HEADER as readonly (string | number)[], ...rows]
      .map((r) => r.map((c) => this.csvCell(c)).join(","))
      .join("\r\n");
  }

  renderHtml(
    result: CostDashboardResultDto,
    titles?: CostDashboardTitles,
    repoSlug?: string,
  ): string {
    const t = result.totals;
    const sum = result.summary;
    const mt = sum?.measuredTotals ?? t;
    const periodLabel =
      sum?.periodLabel.getValue() ??
      (result.daily.length > 0
        ? `${result.daily[0]?.date.getValue() ?? ""} 〜 ${result.daily[result.daily.length - 1]?.date.getValue() ?? ""}`
        : "データなし");
    const compProj = sum?.completedProjectCount.getValue() ?? 0;
    const compIssue = sum?.completedIssueCount.getValue() ?? 0;
    const humanAddLines = sum?.humanAdditions?.getValue() ?? 0;
    const humanDelLines = sum?.humanDeletions?.getValue() ?? 0;
    const aiAddLines =
      (sum?.aiAdditions ?? sum?.totalAdditions)?.getValue() ?? 0;
    const aiDelLines =
      (sum?.aiDeletions ?? sum?.totalDeletions)?.getValue() ?? 0;
    const predCnt = sum?.predictedRecordCount.getValue() ?? 0;
    const usedApi = sum?.usedAnthropicApi.getValue() ?? false;

    const kpi = (
      label: string,
      v: string,
      opts?: { id?: string; cls?: string; sub?: string },
    ) =>
      `<div class="kpi"><div class="kpi-lbl">${this.esc(label)}</div><b class="mono${opts?.cls ? ` ${opts.cls}` : ""}"${opts?.id ? ` id="${opts.id}"` : ""}>${this.esc(v)}</b>${opts?.sub ? `<span class="kpi-sub mono">${this.esc(opts.sub)}</span>` : ""}</div>`;

    const costSub = usedApi
      ? `Anthropic API補正込 (実測ログ ${this.usd(mt.totalCostUsd.getValue())})`
      : predCnt > 0
        ? `予測補完+${predCnt}件 (実測ログ ${this.usd(mt.totalCostUsd.getValue())})`
        : `${t.runCount.getValue().toLocaleString("ja-JP")} 実行`;

    const kpis = [
      kpi("合計 (USD)", this.usd(t.totalCostUsd.getValue()), {
        id: "top-kpi-cost",
        sub: costSub,
      }),
      kpi("総トークン数", this.totalTokens(t).toLocaleString("ja-JP"), {
        id: "top-kpi-tokens",
      }),
      kpi(
        "キャッシュヒット率",
        `${(t.cacheReadRate.getValue() * 100).toFixed(1)}%`,
        { id: "top-kpi-rate" },
      ),
      kpi("Project 達成数（全て）", `${compProj.toLocaleString("ja-JP")} 件`, {
        sub: `集計対象 ${result.projects.length.toLocaleString("ja-JP")} 件`,
      }),
      kpi("Issue 消化数（全て）", `${compIssue.toLocaleString("ja-JP")} 件`, {
        sub: `単体 ${result.standaloneIssues.length.toLocaleString("ja-JP")} 件`,
      }),
      kpi(
        "プラス差分（人間）",
        `+${humanAddLines.toLocaleString("ja-JP")} 行`,
        { cls: "pos" },
      ),
      kpi(
        "行数マイナス差分（人間）",
        `-${humanDelLines.toLocaleString("ja-JP")} 行`,
        { cls: "neg" },
      ),
      kpi("プラス差分（AI）", `+${aiAddLines.toLocaleString("ja-JP")} 行`, {
        cls: "pos",
      }),
      kpi(
        "行数マイナス差分（AI）",
        `-${aiDelLines.toLocaleString("ja-JP")} 行`,
        { cls: "neg" },
      ),
    ].join("");

    const basisToggle =
      predCnt > 0 || usedApi
        ? `<div class="tgrp" role="group" aria-label="データ基準"><button type="button" data-basis="est" class="tbtn on">推定補完込</button><button type="button" data-basis="log" class="tbtn">実測ログのみ</button></div>`
        : "";

    const rawJson = this.renderJson(result);
    const tableMeta = this.buildTableMeta(result);
    const embedded = this.safeJson({
      csv: this.renderCsv(result, titles),
      json: `${JSON.stringify(JSON.parse(rawJson), null, 2)}\n`,
      dailyActivity: this.toPlainDailyActivity(result),
      kpiMeta: {
        estimated: {
          cost: t.totalCostUsd.getValue(),
          projAvg: result.projectAverageCostUsd.getValue(),
          issueAvg: result.issueAverageCostUsd.getValue(),
          tokens: this.totalTokens(t),
          rate: t.cacheReadRate.getValue(),
        },
        measured: {
          cost: mt.totalCostUsd.getValue(),
          projAvg: (
            sum?.measuredProjectAverageCostUsd ?? result.projectAverageCostUsd
          ).getValue(),
          issueAvg: (
            sum?.measuredIssueAverageCostUsd ?? result.issueAverageCostUsd
          ).getValue(),
          tokens: this.totalTokens(mt),
          rate: mt.cacheReadRate.getValue(),
        },
      },
      tableMeta,
    });
    return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>Cost Dashboard</title>
<style>${COST_DASHBOARD_STYLE}</style></head><body>
<div class="topbar"><div class="title-grp"><h1>Cost Dashboard</h1><span id="period-badge" class="period-pill mono"><span class="period-lbl">集計期間</span>${this.esc(periodLabel)}</span></div><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${basisToggle}<section id="downloads" style="display:inline-flex;gap:4px"><button id="dl-csv" type="button">CSV ダウンロード</button><button id="dl-json" type="button">JSON ダウンロード</button></section></div></div>
<section id="kpis" class="kpis">${kpis}</section>
<section id="daily"><div class="cgrid"><div id="chart-act-cost" class="ccard"></div><div id="chart-act-tokens" class="ccard"></div><div id="chart-cache-hit" class="ccard"></div><div id="chart-pr-share" class="ccard"></div><div id="stages" class="ccard"></div><div id="chart-stage-leadtime" class="ccard"></div></div></section>
<div class="tgrid"><section id="projects" class="tcard"><h2><span>Project</span><span class="badge mono">${result.projects.length} 件</span></h2><div class="tscroll">${this.projectTable(result, titles, repoSlug)}</div></section><section id="issues" class="tcard"><h2><span>単体 Issue</span><span class="badge mono">${result.standaloneIssues.length} 件</span></h2><div class="tscroll">${this.issueTable(result.standaloneIssues, titles, repoSlug)}</div></section></div>
<script id="data" type="application/json">${embedded}</script>
<script>${COST_DASHBOARD_SCRIPT}</script>
</body></html>`;
  }

  private toPlainDailyActivity(
    result: CostDashboardResultDto,
  ): readonly Record<string, string | number>[] {
    if (!result.dailyActivity) {
      return result.daily.map((d) => ({
        date: d.date.getValue(),
        totalCostUsd: d.totalCostUsd.getValue(),
        runCount: d.runCount.getValue(),
        ...ZERO_DAILY_EXTRA,
      }));
    }
    const nv = (vo: { getValue(): number } | undefined, fb = 0): number =>
      vo?.getValue() ?? fb;
    return result.dailyActivity.map((a: CostDashboardDailyActivityDto) => {
      const stDec = nv(a.stageDecomposeUsd);
      const stSpec = nv(a.stageSpecUsd);
      const stImpl = nv(a.stageImplementUsd);
      const stRev = nv(a.stageReviewUsd);
      const stRevis = nv(a.stageReviseUsd);
      const stOth = nv(a.stageOtherUsd);
      const ltDec = nv(a.stageDecomposeSec);
      const ltSpec = nv(a.stageSpecSec);
      const ltImpl = nv(a.stageImplementSec);
      const ltRev = nv(a.stageReviewSec);
      const ltRevis = nv(a.stageReviseSec);
      const ltOth = nv(a.stageOtherSec);
      return {
        date: a.date.getValue(),
        totalCostUsd: a.totalCostUsd.getValue(),
        runCount: a.runCount.getValue(),
        uncachedTokens: a.uncachedTokens.getValue(),
        inputTokens: a.inputTokens.getValue(),
        outputTokens: a.outputTokens.getValue(),
        cachedTokens: a.cachedTokens.getValue(),
        cacheReadInputTokens: a.cacheReadInputTokens.getValue(),
        cacheCreationInputTokens: a.cacheCreationInputTokens.getValue(),
        pullRequestCount: a.pullRequestCount.getValue(),
        leafPullRequestCount: a.leafPullRequestCount.getValue(),
        projectPullRequestCount: a.projectPullRequestCount.getValue(),
        commitCount: a.commitCount.getValue(),
        additions: a.additions.getValue(),
        deletions: a.deletions.getValue(),
        changedLines: a.changedLines.getValue(),
        prAiOnlyCount: a.prAiOnlyCount.getValue(),
        prAiDevHumanReviewCount: a.prAiDevHumanReviewCount.getValue(),
        prAiAndHumanDevCount: a.prAiAndHumanDevCount.getValue(),
        prHumanOnlyCount: a.prHumanOnlyCount.getValue(),
        stageDecomposeUsd: stDec,
        stageSpecUsd: stSpec,
        stageImplementUsd: stImpl,
        stageReviewUsd: stRev,
        stageReviseUsd: stRevis,
        stageOtherUsd: stOth,
        stageDecomposeSec: ltDec,
        stageSpecSec: ltSpec,
        stageImplementSec: ltImpl,
        stageReviewSec: ltRev,
        stageReviseSec: ltRevis,
        stageOtherSec: ltOth,
        measuredCostUsd: nv(a.measuredCostUsd, a.totalCostUsd.getValue()),
        measuredRunCount: nv(a.measuredRunCount, a.runCount.getValue()),
        measuredUncachedTokens: nv(
          a.measuredUncachedTokens,
          a.uncachedTokens.getValue(),
        ),
        measuredInputTokens: nv(
          a.measuredInputTokens,
          a.inputTokens.getValue(),
        ),
        measuredOutputTokens: nv(
          a.measuredOutputTokens,
          a.outputTokens.getValue(),
        ),
        measuredCachedTokens: nv(
          a.measuredCachedTokens,
          a.cachedTokens.getValue(),
        ),
        measuredCacheReadInputTokens: nv(
          a.measuredCacheReadInputTokens,
          a.cacheReadInputTokens.getValue(),
        ),
        measuredCacheCreationInputTokens: nv(
          a.measuredCacheCreationInputTokens,
          a.cacheCreationInputTokens.getValue(),
        ),
        measuredStageDecomposeUsd: nv(a.measuredStageDecomposeUsd, stDec),
        measuredStageSpecUsd: nv(a.measuredStageSpecUsd, stSpec),
        measuredStageImplementUsd: nv(a.measuredStageImplementUsd, stImpl),
        measuredStageReviewUsd: nv(a.measuredStageReviewUsd, stRev),
        measuredStageReviseUsd: nv(a.measuredStageReviseUsd, stRevis),
        measuredStageOtherUsd: nv(a.measuredStageOtherUsd, stOth),
        measuredStageDecomposeSec: nv(a.measuredStageDecomposeSec, ltDec),
        measuredStageSpecSec: nv(a.measuredStageSpecSec, ltSpec),
        measuredStageImplementSec: nv(a.measuredStageImplementSec, ltImpl),
        measuredStageReviewSec: nv(a.measuredStageReviewSec, ltRev),
        measuredStageReviseSec: nv(a.measuredStageReviseSec, ltRevis),
        measuredStageOtherSec: nv(a.measuredStageOtherSec, ltOth),
      };
    });
  }

  private buildTableMeta(
    result: CostDashboardResultDto,
  ): Record<string, readonly number[]> {
    const out: Record<string, readonly number[]> = {};
    const tuple = (t: CostDashboardTotalsDto) =>
      [
        t.totalCostUsd.getValue(),
        t.runCount.getValue(),
        t.numTurns.getValue(),
        this.totalTokens(t),
      ] as const;
    for (const p of result.projects) {
      const n = p.projectNumber.getValue();
      const pe = tuple(p.totals);
      const pm = tuple(p.measuredTotals ?? p.totals);
      out[`p:${n}`] = [...pe, ...pm];
      const sumE = [0, 0, 0, 0];
      const sumM = [0, 0, 0, 0];
      for (const i of p.issues) {
        const num = i.issueNumber.getValue();
        const ie = tuple(i.totals);
        const im = tuple(i.measuredTotals ?? i.totals);
        out[`c:${n}:${num}`] = [...ie, ...im];
        for (let k = 0; k < 4; k++) {
          sumE[k] = (sumE[k] ?? 0) + (ie[k] ?? 0);
          sumM[k] = (sumM[k] ?? 0) + (im[k] ?? 0);
        }
      }
      out[`o:${n}`] = [
        Math.max(0, pe[0] - (sumE[0] ?? 0)),
        Math.max(0, pe[1] - (sumE[1] ?? 0)),
        Math.max(0, pe[2] - (sumE[2] ?? 0)),
        Math.max(0, pe[3] - (sumE[3] ?? 0)),
        Math.max(0, pm[0] - (sumM[0] ?? 0)),
        Math.max(0, pm[1] - (sumM[1] ?? 0)),
        Math.max(0, pm[2] - (sumM[2] ?? 0)),
        Math.max(0, pm[3] - (sumM[3] ?? 0)),
      ];
    }
    for (const i of result.standaloneIssues) {
      const num = i.issueNumber.getValue();
      const ie = tuple(i.totals);
      const im = tuple(i.measuredTotals ?? i.totals);
      out[`s:${num}`] = [...ie, ...im];
    }
    return out;
  }

  private extractRowMetrics(
    item: CostDashboardProjectDto | CostDashboardIssueDto,
  ): TableRowMetrics {
    const add = item.additions?.getValue() ?? 0;
    const del = item.deletions?.getValue() ?? 0;
    return {
      cost: item.totals.totalCostUsd.getValue(),
      add,
      del,
      lines: item.changedLines?.getValue() ?? add + del,
      commits: item.commitCount?.getValue() ?? 0,
      runs: item.totals.runCount.getValue(),
      turns: item.totals.numTurns.getValue(),
      tokens: this.totalTokens(item.totals),
    };
  }

  private issueRefHtml(
    n: number,
    repoSlug: string | undefined,
    stopPropagation = false,
  ): string {
    const cleanRepo =
      repoSlug && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repoSlug)
        ? repoSlug
        : undefined;
    if (!cleanRepo) return `#${n}`;
    const stopAttr = stopPropagation
      ? ' onclick="event.stopPropagation()"'
      : "";
    return `<a class="ilink" href="https://github.com/${this.esc(cleanRepo)}/issues/${n}" target="_blank" rel="noopener noreferrer"${stopAttr}>#${n}</a>`;
  }

  private projectTable(
    result: CostDashboardResultDto,
    titles?: CostDashboardTitles,
    repoSlug?: string,
  ): string {
    const head = this.head([
      "Project / 行",
      "USD",
      "変更行数",
      "コミット",
      "Run",
      "ターン",
      "トークン",
    ]);
    const body = result.projects
      .map((p) => {
        const n = p.projectNumber.getValue();
        const pm = this.extractRowMetrics(p);
        const childMetrics = p.issues.map((i) => ({
          num: i.issueNumber.getValue(),
          m: this.extractRowMetrics(i),
        }));
        const sum = childMetrics.reduce<TableRowMetrics>(
          (a, { m }) => ({
            cost: a.cost + m.cost,
            add: a.add + m.add,
            del: a.del + m.del,
            lines: a.lines + m.lines,
            commits: a.commits + m.commits,
            runs: a.runs + m.runs,
            turns: a.turns + m.turns,
            tokens: a.tokens + m.tokens,
          }),
          ZERO_ROW_METRICS,
        );
        const own: TableRowMetrics = {
          cost: Math.max(0, pm.cost - sum.cost),
          add: Math.max(0, pm.add - sum.add),
          del: Math.max(0, pm.del - sum.del),
          lines: Math.max(0, pm.lines - sum.lines),
          commits: Math.max(0, pm.commits - sum.commits),
          runs: Math.max(0, pm.runs - sum.runs),
          turns: Math.max(0, pm.turns - sum.turns),
          tokens: Math.max(0, pm.tokens - sum.tokens),
        };
        const plainProj = this.plainIssueLabel(n, titles);
        const childRow = (
          rowKey: string,
          labelHtml: string,
          m: TableRowMetrics,
        ) =>
          `<tr class="c" data-parent="${n}" data-row="${rowKey}" hidden><td>${labelHtml}</td>${this.cells(m)}</tr>`;
        return [
          `<tr class="p" data-id="${n}" data-row="p:${n}"><td data-v="${this.esc(plainProj)}">▶ ${this.issueRefHtml(n, repoSlug, true)}${this.titleSuffix(n, titles)}</td>${this.cells(pm, true)}</tr>`,
          childRow(`o:${n}`, "親自身・統合 PR", own),
          ...childMetrics.map(({ num, m }) =>
            childRow(
              `c:${n}:${num}`,
              `子 ${this.issueRefHtml(num, repoSlug)}${this.titleSuffix(num, titles)}`,
              m,
            ),
          ),
        ].join("");
      })
      .join("");
    return `<table id="project-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
  }

  private issueTable(
    issues: readonly CostDashboardIssueDto[],
    titles?: CostDashboardTitles,
    repoSlug?: string,
  ): string {
    const head = this.head(
      ["Issue", "USD", "変更行数", "コミット", "Run", "ターン", "トークン"],
      true,
    );
    const body = issues
      .map((i) => {
        const n = i.issueNumber.getValue();
        const m = this.extractRowMetrics(i);
        const plainLabel = this.plainIssueLabel(n, titles);
        const htmlLabel = `${this.issueRefHtml(n, repoSlug)}${this.titleSuffix(n, titles)}`;
        return `<tr data-row="s:${n}"><td data-v="${this.esc(plainLabel)}">${htmlLabel}</td>${this.cells(m, true)}</tr>`;
      })
      .join("");
    return `<table id="issue-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
  }

  private plainIssueLabel(n: number, titles?: CostDashboardTitles): string {
    return `#${n}${titles?.get(n) !== undefined ? ` ${titles.get(n)}` : ""}`;
  }

  private head(cols: string[], sortable = true): string {
    return `<tr>${cols.map((c) => `<th${sortable ? ' class="s"' : ""}>${this.esc(c)}</th>`).join("")}</tr>`;
  }

  private diffHtml(lines: number, add: number, del: number): string {
    if (lines === 0 && add === 0 && del === 0) return "0";
    return `${lines.toLocaleString("ja-JP")}<span class="diff-sub">(<span class="pos">+${add.toLocaleString("ja-JP")}</span>/<span class="neg">-${del.toLocaleString("ja-JP")}</span>)</span>`;
  }

  private cells(m: TableRowMetrics, sortable = false): string {
    const td = (shown: string, v: number) =>
      `<td${sortable ? ` data-v="${v}"` : ""}>${shown}</td>`;
    return [
      td(this.usd(m.cost), m.cost),
      td(this.diffHtml(m.lines, m.add, m.del), m.lines),
      td(String(m.commits), m.commits),
      td(String(m.runs), m.runs),
      td(String(m.turns), m.turns),
      td(String(m.tokens), m.tokens),
    ].join("");
  }

  private titleSuffix(n: number, titles?: CostDashboardTitles): string {
    const t = titles?.get(n);
    return t === undefined ? "" : ` ${this.esc(t)}`;
  }

  private totalTokens(t: CostDashboardTotalsDto): number {
    return (
      t.inputTokens.getValue() +
      t.outputTokens.getValue() +
      t.cacheReadInputTokens.getValue() +
      t.cacheCreationInputTokens.getValue()
    );
  }

  private totalsCells(t: CostDashboardTotalsDto): number[] {
    return [
      t.totalCostUsd.getValue(),
      t.runCount.getValue(),
      t.numTurns.getValue(),
      t.inputTokens.getValue(),
      t.outputTokens.getValue(),
      t.cacheReadInputTokens.getValue(),
      t.cacheCreationInputTokens.getValue(),
      t.cacheReadRate.getValue(),
    ];
  }

  private usd(v: number): string {
    return `$${v.toFixed(2)}`;
  }

  private csvCell(v: string | number): string {
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  private esc(s: string): string {
    return s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /** `<script>` 内へ安全に埋め込める JSON（`<` `>` `&` と行区切り文字をエスケープ）。 */
  private safeJson(v: unknown): string {
    return JSON.stringify(v)
      .replace(/</g, "\\u003c")
      .replace(/>/g, "\\u003e")
      .replace(/&/g, "\\u0026")
      .split("\u2028")
      .join("\\u2028")
      .split("\u2029")
      .join("\\u2029");
  }
}
