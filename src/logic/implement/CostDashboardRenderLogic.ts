import { injectable } from "inversify";
import type {
  CostDashboardIssueDto,
  CostDashboardResultDto,
  CostDashboardStageCostDto,
  CostDashboardTotalsDto,
} from "../../../core/entities/dto/index.ts";
import { stringifyWithVo } from "../../../core/entities/vo/index.ts";
import type {
  CostDashboardTitles,
  ICostDashboardRenderLogic,
} from "../interfaces/ICostDashboardRenderLogic.ts";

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

const STAGE_COLORS = [
  "#2a6fdb",
  "#e08a1e",
  "#2f9e6f",
  "#9b59b6",
  "#d64550",
  "#7f8c8d",
];

const STYLE = `body{font-family:system-ui,sans-serif;margin:24px;color:#222}
.kpis{display:flex;flex-wrap:wrap;gap:12px}.kpi{border:1px solid #ccd;border-radius:8px;padding:10px 16px;min-width:140px}
.kpi b{display:block;font-size:20px}table{border-collapse:collapse;margin:8px 0 24px;width:100%}
th,td{border-bottom:1px solid #ddd;padding:4px 8px;text-align:right}th:first-child,td:first-child,td.t{text-align:left}
th.s{cursor:pointer}tr.p{cursor:pointer;background:#f4f6fb}tr.c td:first-child{padding-left:28px}
.bar{display:flex;height:18px;border-radius:4px;overflow:hidden}.sw{display:inline-block;width:10px;height:10px;margin:0 4px 0 12px}
button{margin-right:8px}[hidden]{display:none}`;

const SCRIPT = `(function(){
function dl(n,t,m){var a=document.createElement("a");a.href=URL.createObjectURL(new Blob([t],{type:m}));a.download=n;a.click();}
var d=JSON.parse(document.getElementById("data").textContent);
document.getElementById("dl-csv").onclick=function(){dl("cost-dashboard.csv",d.csv,"text/csv");};
document.getElementById("dl-json").onclick=function(){dl("cost-dashboard.json",d.json,"application/json");};
document.querySelectorAll("tr.p").forEach(function(r){r.onclick=function(){
var id=r.getAttribute("data-id");document.querySelectorAll('tr.c[data-parent="'+id+'"]').forEach(function(c){c.hidden=!c.hidden;});};});
document.querySelectorAll("th.s").forEach(function(h){h.onclick=function(){
var t=h.closest("table"),i=Array.prototype.indexOf.call(h.parentNode.children,h),dir=h.getAttribute("data-dir")==="asc"?-1:1;
h.setAttribute("data-dir",dir===1?"asc":"desc");var b=t.tBodies[0],rows=Array.prototype.slice.call(b.rows);
rows.sort(function(x,y){var a=x.cells[i].getAttribute("data-v"),c=y.cells[i].getAttribute("data-v"),n=Number(a),m=Number(c);
return (isNaN(n)||isNaN(m)?a.localeCompare(c):n-m)*dir;});rows.forEach(function(r){b.appendChild(r);});};});
})();`;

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
      for (const i of p.issues)
        add("child", pn, i.issueNumber.getValue(), i.totals);
    }
    for (const i of result.standaloneIssues)
      add("standalone", "", i.issueNumber.getValue(), i.totals);
    return [CSV_HEADER as readonly (string | number)[], ...rows]
      .map((r) => r.map((c) => this.csvCell(c)).join(","))
      .join("\r\n");
  }

  renderHtml(
    result: CostDashboardResultDto,
    titles?: CostDashboardTitles,
  ): string {
    const t = result.totals;
    const kpi = (label: string, v: string) =>
      `<div class="kpi">${this.esc(label)}<b>${this.esc(v)}</b></div>`;
    const kpis = [
      kpi("合計 (USD)", this.usd(t.totalCostUsd.getValue())),
      kpi("Project 平均", this.usd(result.projectAverageCostUsd.getValue())),
      kpi("Issue 平均", this.usd(result.issueAverageCostUsd.getValue())),
      kpi("総トークン", String(this.totalTokens(t))),
      kpi(
        "キャッシュ読取率",
        `${(t.cacheReadRate.getValue() * 100).toFixed(1)}%`,
      ),
    ].join("");
    const embedded = this.safeJson({
      csv: this.renderCsv(result, titles),
      json: this.renderJson(result),
    });
    return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>Cost Dashboard</title>
<style>${STYLE}</style></head><body>
<h1>Cost Dashboard</h1>
<section id="kpis" class="kpis">${kpis}</section>
<section id="daily"><h2>日次コスト推移</h2>${this.dailySvg(result)}</section>
<section id="stages"><h2>工程別内訳</h2>${this.stageBlock(result.stages)}</section>
<section id="projects"><h2>Project</h2>${this.projectTable(result, titles)}</section>
<section id="issues"><h2>単体 Issue</h2>${this.issueTable(result.standaloneIssues, titles)}</section>
<section id="downloads"><button id="dl-csv" type="button">CSV ダウンロード</button><button id="dl-json" type="button">JSON ダウンロード</button></section>
<script id="data" type="application/json">${embedded}</script>
<script>${SCRIPT}</script>
</body></html>`;
  }

  private projectTable(
    result: CostDashboardResultDto,
    titles?: CostDashboardTitles,
  ): string {
    const head = this.head([
      "Project / 行",
      "USD",
      "Run",
      "ターン",
      "トークン",
    ]);
    const body = result.projects
      .map((p) => {
        const n = p.projectNumber.getValue();
        const sum = p.issues.reduce(
          (a, i) => ({
            cost: a.cost + i.totals.totalCostUsd.getValue(),
            runs: a.runs + i.totals.runCount.getValue(),
            turns: a.turns + i.totals.numTurns.getValue(),
            tokens: a.tokens + this.totalTokens(i.totals),
          }),
          { cost: 0, runs: 0, turns: 0, tokens: 0 },
        );
        const own = {
          cost: Math.max(0, p.totals.totalCostUsd.getValue() - sum.cost),
          runs: Math.max(0, p.totals.runCount.getValue() - sum.runs),
          turns: Math.max(0, p.totals.numTurns.getValue() - sum.turns),
          tokens: Math.max(0, this.totalTokens(p.totals) - sum.tokens),
        };
        const child = (label: string, c: typeof own) =>
          `<tr class="c" data-parent="${n}" hidden><td>${label}</td>${this.cells(c.cost, c.runs, c.turns, c.tokens)}</tr>`;
        return [
          `<tr class="p" data-id="${n}"><td>▶ #${n}${this.titleSuffix(n, titles)}</td>${this.cells(p.totals.totalCostUsd.getValue(), p.totals.runCount.getValue(), p.totals.numTurns.getValue(), this.totalTokens(p.totals))}</tr>`,
          child("親自身・統合 PR", own),
          ...p.issues.map((i) =>
            child(
              `子 #${i.issueNumber.getValue()}${this.titleSuffix(i.issueNumber.getValue(), titles)}`,
              {
                cost: i.totals.totalCostUsd.getValue(),
                runs: i.totals.runCount.getValue(),
                turns: i.totals.numTurns.getValue(),
                tokens: this.totalTokens(i.totals),
              },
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
  ): string {
    const head = this.head(["Issue", "USD", "Run", "ターン", "トークン"], true);
    const body = issues
      .map((i) => {
        const n = i.issueNumber.getValue();
        const label = `#${n}${this.titleSuffix(n, titles)}`;
        return `<tr><td data-v="${this.esc(label)}">${this.esc(label)}</td>${this.cells(i.totals.totalCostUsd.getValue(), i.totals.runCount.getValue(), i.totals.numTurns.getValue(), this.totalTokens(i.totals), true)}</tr>`;
      })
      .join("");
    return `<table id="issue-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
  }

  private stageBlock(stages: readonly CostDashboardStageCostDto[]): string {
    const total = stages.reduce((a, s) => a + s.totalCostUsd.getValue(), 0);
    const seg = stages
      .map((s, i) => {
        const pct = total > 0 ? (s.totalCostUsd.getValue() / total) * 100 : 0;
        return `<div style="width:${pct.toFixed(2)}%;background:${STAGE_COLORS[i % STAGE_COLORS.length]}" title="${this.esc(s.stage.getValue())}"></div>`;
      })
      .join("");
    const legend = stages
      .map(
        (s, i) =>
          `<span><span class="sw" style="background:${STAGE_COLORS[i % STAGE_COLORS.length]}"></span>${this.esc(s.stage.getValue())} ${this.usd(s.totalCostUsd.getValue())}</span>`,
      )
      .join("");
    return `<div class="bar">${seg}</div><p>${legend}</p>`;
  }

  private dailySvg(result: CostDashboardResultDto): string {
    const w = 600;
    const h = 160;
    const days = result.daily;
    const max = Math.max(0, ...days.map((d) => d.totalCostUsd.getValue()));
    const bw = days.length > 0 ? w / days.length : w;
    const bars = days
      .map((d, i) => {
        const v = d.totalCostUsd.getValue();
        const bh = max > 0 ? (v / max) * (h - 10) : 0;
        return `<rect x="${(i * bw + 1).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${bh.toFixed(1)}" fill="#2a6fdb"><title>${this.esc(d.date.getValue())}: ${this.usd(v)}</title></rect>`;
      })
      .join("");
    return `<svg role="img" aria-label="日次コスト推移" viewBox="0 0 ${w} ${h}" width="100%" height="${h}">${bars}</svg>`;
  }

  private head(cols: string[], sortable = true): string {
    return `<tr>${cols.map((c) => `<th${sortable ? ' class="s"' : ""}>${this.esc(c)}</th>`).join("")}</tr>`;
  }

  private cells(
    cost: number,
    runs: number,
    turns: number,
    tokens: number,
    sortable = false,
  ): string {
    const td = (shown: string, v: number) =>
      `<td${sortable ? ` data-v="${v}"` : ""}>${shown}</td>`;
    return [
      td(this.usd(cost), cost),
      td(String(runs), runs),
      td(String(turns), turns),
      td(String(tokens), tokens),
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
