#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   ./.github/scripts/cost-dashboard.sh [options] [owner/repo]
#
# Options:
#   --from YYYY-MM-DD   Start execution date (UTC, inclusive)
#   --to YYYY-MM-DD     End execution date (UTC, inclusive)
#   --days N            Past N days ending at --to or today (default: 30)
#   --project N         Parent Project Issue number (lifecycle cumulative total)
#   --issue N           Issue number (lifecycle cumulative total)
#   --repo owner/repo   Target GitHub repository (defaults to current gh repo)
#   --cache-dir DIR     Cache & output directory (default: .cache/toheros-cost)
#   --no-open           Do not open the generated HTML dashboard in a browser
#   -h, --help          Show this help message
#
# Collects [claude-usage] lines from completed GitHub Actions workflow runs via
# `gh api`, caches per-run extracted records under `.cache/toheros-cost/`,
# resolves Issue titles and Sub-issues parent relations via GraphQL, and
# generates a standalone HTML dashboard (`cost-dashboard.html`) plus CSV/JSON.
#
# Prerequisites:
#   `gh` CLI (authenticated with `repo` read access) and `node` (>= 20).

usage() {
  cat <<'USAGE'
Usage: cost-dashboard.sh [options] [owner/repo]

Options:
  --from YYYY-MM-DD   Start execution date (UTC, inclusive)
  --to YYYY-MM-DD     End execution date (UTC, inclusive)
  --days N            Past N days ending at --to or today (default: 30)
  --project N         Parent Project Issue number (lifecycle cumulative)
  --issue N           Issue number (lifecycle cumulative)
  --repo owner/repo   Target GitHub repository
  --cache-dir DIR     Cache & output directory (default: .cache/toheros-cost)
  --no-open           Skip opening the HTML dashboard in a browser
  -h, --help          Show this help message
USAGE
}

OPT_FROM=""
OPT_TO=""
OPT_DAYS=""
OPT_PROJECT=""
OPT_ISSUE=""
OPT_REPO="${TOHEROS_COST_REPO:-}"
OPT_CACHE_DIR="${TOHEROS_COST_CACHE_DIR:-.cache/toheros-cost}"
OPT_NO_OPEN="0"

while [ $# -gt 0 ]; do
  case "$1" in
    --from)
      [ $# -ge 2 ] || { echo "Error: --from requires YYYY-MM-DD" >&2; exit 1; }
      OPT_FROM="$2"; shift 2 ;;
    --from=*)
      OPT_FROM="${1#*=}"; shift ;;
    --to)
      [ $# -ge 2 ] || { echo "Error: --to requires YYYY-MM-DD" >&2; exit 1; }
      OPT_TO="$2"; shift 2 ;;
    --to=*)
      OPT_TO="${1#*=}"; shift ;;
    --days)
      [ $# -ge 2 ] || { echo "Error: --days requires a positive integer" >&2; exit 1; }
      OPT_DAYS="$2"; shift 2 ;;
    --days=*)
      OPT_DAYS="${1#*=}"; shift ;;
    --project)
      [ $# -ge 2 ] || { echo "Error: --project requires an Issue number" >&2; exit 1; }
      OPT_PROJECT="$2"; shift 2 ;;
    --project=*)
      OPT_PROJECT="${1#*=}"; shift ;;
    --issue)
      [ $# -ge 2 ] || { echo "Error: --issue requires an Issue number" >&2; exit 1; }
      OPT_ISSUE="$2"; shift 2 ;;
    --issue=*)
      OPT_ISSUE="${1#*=}"; shift ;;
    --repo)
      [ $# -ge 2 ] || { echo "Error: --repo requires owner/repo" >&2; exit 1; }
      OPT_REPO="$2"; shift 2 ;;
    --repo=*)
      OPT_REPO="${1#*=}"; shift ;;
    --cache-dir)
      [ $# -ge 2 ] || { echo "Error: --cache-dir requires a directory path" >&2; exit 1; }
      OPT_CACHE_DIR="$2"; shift 2 ;;
    --cache-dir=*)
      OPT_CACHE_DIR="${1#*=}"; shift ;;
    --no-open)
      OPT_NO_OPEN="1"; shift ;;
    -h|--help)
      usage; exit 0 ;;
    -*)
      echo "Error: Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
    *)
      if [ -z "$OPT_REPO" ]; then
        OPT_REPO="$1"; shift
      else
        echo "Error: Unexpected argument: $1" >&2
        usage >&2
        exit 1
      fi ;;
  esac
done

if [ -z "$OPT_REPO" ]; then
  OPT_REPO="$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)"
fi

if [ -z "$OPT_REPO" ] || [[ "$OPT_REPO" != */* ]]; then
  echo "Error: Could not resolve target repository. Pass --repo <owner/repo> or run inside a GitHub repository." >&2
  exit 1
fi

export OPT_FROM OPT_TO OPT_DAYS OPT_PROJECT OPT_ISSUE OPT_REPO OPT_CACHE_DIR OPT_NO_OPEN

node --input-type=module <<'EOF'
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const PLACEHOLDER = "{{ISSUE_NUMBER}}";
const PREFIX = "[claude-usage]";
const STAGES = ["Decompose", "Spec", "Implement", "Review", "Revise", "Other"];
const EXCLUDED_WORKFLOWS = [
  "deploy-and-discover",
  "deploy-and-loop",
  "release deploy",
  "approve-release",
  "human approve",
  "translate-readme",
  "translate readme",
];
const NON_CLAUDE_WORKFLOW_FILES = new Set([
  "auto-merge-gate3.yml",
  "kanban-sync.yml",
  "lint.yml",
  "typecheck.yml",
  "test.yml",
]);
const STAGE_BY_WORKFLOW = [
  [/decompos/i, "Decompose"],
  [/spec/i, "Spec"],
  [/revis/i, "Revise"],
  [/review/i, "Review"],
  [/implement/i, "Implement"],
];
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
];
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

const die = (msg) => {
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
};
const isDateStr = (s) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const parsePosInt = (raw, flag) => {
  if (!raw) return undefined;
  const n = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0)
    die(`${flag} must be a positive integer (got: ${raw})`);
  return n;
};
const shiftDays = (isoDate, deltaDays) =>
  new Date(Date.parse(`${isoDate}T00:00:00Z`) + deltaDays * 86_400_000)
    .toISOString()
    .slice(0, 10);

const repoSlug = (process.env.OPT_REPO || "").trim();
const slashIdx = repoSlug.indexOf("/");
if (slashIdx <= 0 || slashIdx === repoSlug.length - 1)
  die(`Invalid repository "${repoSlug}". Expected <owner>/<repo>.`);
const repoOwner = repoSlug.slice(0, slashIdx);
const repoName = repoSlug.slice(slashIdx + 1);

const rawFrom = (process.env.OPT_FROM || "").trim();
const rawTo = (process.env.OPT_TO || "").trim();
if (rawFrom && !isDateStr(rawFrom))
  die(`--from must be YYYY-MM-DD (got: ${rawFrom})`);
if (rawTo && !isDateStr(rawTo)) die(`--to must be YYYY-MM-DD (got: ${rawTo})`);
const daysOpt = parsePosInt((process.env.OPT_DAYS || "").trim(), "--days");
const projectOpt = parsePosInt(
  (process.env.OPT_PROJECT || "").trim(),
  "--project",
);
const issueOpt = parsePosInt((process.env.OPT_ISSUE || "").trim(), "--issue");
const noOpen = process.env.OPT_NO_OPEN === "1";
const cacheDir = resolve(process.env.OPT_CACHE_DIR || ".cache/toheros-cost");

const today = new Date().toISOString().slice(0, 10);
const lifecycle = projectOpt !== undefined || issueOpt !== undefined;
let filterFrom = rawFrom || undefined;
let filterTo = rawTo || undefined;
if (!lifecycle && !filterFrom) {
  if (daysOpt !== undefined || !filterTo) {
    const anchor = filterTo || today;
    const span = daysOpt ?? 30;
    filterFrom = shiftDays(anchor, -(span - 1));
    if (!filterTo) filterTo = anchor;
  }
}
if (filterFrom && filterTo && filterFrom > filterTo)
  die(`--from (${filterFrom}) must not be after --to (${filterTo})`);

function loadBranchPatterns() {
  const defaults = {
    projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
    issue: "feature/issue-{{ISSUE_NUMBER}}",
    childIssue: "feature/issue-{{ISSUE_NUMBER}}",
  };
  const isValidPattern = (p) =>
    typeof p === "string" &&
    p.trim().length > 0 &&
    p.split(PLACEHOLDER).length === 2 &&
    !/[\s~^:?*[\\"';&|<>`$]/.test(p);
  try {
    const cfg = JSON.parse(
      readFileSync(".github/toheros.config.json", "utf8"),
    );
    const b = cfg?.branches ?? {};
    return {
      projectBase: isValidPattern(b.projectBase)
        ? b.projectBase.trim()
        : defaults.projectBase,
      issue: isValidPattern(b.issue) ? b.issue.trim() : defaults.issue,
      childIssue: isValidPattern(b.childIssue)
        ? b.childIssue.trim()
        : defaults.childIssue,
    };
  } catch {
    return defaults;
  }
}

function runGh(args, inputStr) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("gh", args, {
      stdio: [inputStr !== undefined ? "pipe" : "ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout.on("data", (c) => out.push(c));
    child.stderr.on("data", (c) => err.push(c));
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      if (code === 0) resolvePromise(stdout);
      else
        rejectPromise(
          new Error(`gh ${args.join(" ")} exited ${code}: ${stderr.trim()}`),
        );
    });
    if (inputStr !== undefined) {
      child.stdin.write(inputStr);
      child.stdin.end();
    }
  });
}

async function ghJson(endpoint) {
  const out = await runGh(["api", endpoint]);
  return JSON.parse(out);
}

async function ghGraphql(query, variables = {}, extraHeaders = []) {
  const headerArgs = extraHeaders.flatMap((h) => ["-H", h]);
  const out = await runGh(
    ["api", "graphql", ...headerArgs, "--input", "-"],
    JSON.stringify({ query, variables }),
  );
  const parsed = JSON.parse(out);
  if (parsed.errors?.length)
    throw new Error(JSON.stringify(parsed.errors));
  return parsed.data;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (idx < items.length) {
        const cur = idx++;
        results[cur] = await fn(items[cur], cur);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

const isExcludedWorkflow = (name) => {
  const n = String(name || "").toLowerCase();
  return EXCLUDED_WORKFLOWS.some((w) => n.includes(w));
};

const shouldSkipWorkflowDef = (wf) => {
  const p = String(wf.path || "");
  const base = p.split("/").pop() || "";
  if (p.startsWith("dynamic/") || base.startsWith("reusable-")) return true;
  if (NON_CLAUDE_WORKFLOW_FILES.has(base)) return true;
  return isExcludedWorkflow(wf.name) || isExcludedWorkflow(base);
};

const isNonClaudeJobName = (name) => {
  const seg = String(name || "")
    .split("/")
    .pop()
    .trim()
    .toLowerCase();
  return (
    seg === "resolve-config" ||
    seg.startsWith("prepare") ||
    seg.startsWith("apply") ||
    seg.startsWith("resolve lock") ||
    seg.startsWith("resolve concurrency lock") ||
    seg.startsWith("advance parent") ||
    seg.startsWith("gate 3") ||
    seg.includes("kanban sync")
  );
};

function parseClaudeUsageLine(line) {
  try {
    const idx = line.indexOf(PREFIX);
    if (idx < 0) return null;
    const rest = line.slice(idx + PREFIX.length);
    const kv = new Map();
    for (const token of rest.split(/\s+/)) {
      if (!token) continue;
      const eq = token.indexOf("=");
      if (eq <= 0) continue;
      kv.set(token.slice(0, eq), token.slice(eq + 1));
    }
    const prompt = kv.get("prompt");
    if (!prompt) return null;
    const num = (k) => {
      const raw = kv.get(k);
      if (raw === undefined || raw === "") return undefined;
      const n = Number(raw);
      return Number.isFinite(n) ? n : undefined;
    };
    const count = (k) => {
      const n = num(k);
      return n !== undefined && Number.isSafeInteger(n) && n >= 0
        ? n
        : undefined;
    };
    const cost = () => {
      const n = num("total_cost_usd");
      return n !== undefined && n >= 0 ? n : undefined;
    };
    const posInt = (k) => {
      const n = num(k);
      return n !== undefined && Number.isSafeInteger(n) && n > 0
        ? n
        : undefined;
    };
    const text = (k) => {
      const raw = kv.get(k);
      return raw ? raw : undefined;
    };
    return {
      prompt,
      totalCostUsd: cost(),
      numTurns: count("num_turns"),
      durationMs: count("duration_ms"),
      inputTokens: count("input_tokens"),
      outputTokens: count("output_tokens"),
      cacheCreationInputTokens: count("cache_creation_input_tokens"),
      cacheReadInputTokens: count("cache_read_input_tokens"),
      stage: text("stage"),
      model: text("model"),
      effort: text("effort"),
      issueNumber: posInt("issue"),
      parentIssueNumber: posInt("parent_issue"),
      pullRequestNumber: posInt("pr"),
    };
  } catch {
    return null;
  }
}

const patternToRegex = (pattern, rep) =>
  new RegExp(
    `^${pattern
      .split(PLACEHOLDER)
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(rep)}$`,
  );

function extractIssueFromBranch(branch, patterns) {
  for (const p of patterns) {
    if (!p || !p.includes(PLACEHOLDER)) continue;
    const m = patternToRegex(p, "(\\d+)").exec(branch);
    const n = Number(m?.[1]);
    if (Number.isSafeInteger(n) && n > 0) return n;
  }
  return undefined;
}

function aggregate({ runs, relations, branchPatterns, filter }) {
  const parentOf = new Map();
  for (const r of relations)
    if (r.parentIssueNumber !== null)
      parentOf.set(r.issueNumber, r.parentIssueNumber);
  const projectSet = new Set(parentOf.values());
  const fFrom = filter?.from;
  const fTo = filter?.to;
  const fProject = filter?.project;
  const fIssue = filter?.issue;
  const isLifecycle = fProject !== undefined || fIssue !== undefined;

  const newAcc = () => ({
    cost: 0,
    runs: new Set(),
    turns: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheCreate: 0,
  });
  const emptyStages = () => ({
    Decompose: 0,
    Spec: 0,
    Implement: 0,
    Review: 0,
    Revise: 0,
    Other: 0,
  });
  const toTotals = (a) => {
    const denom = a.input + a.cacheRead + a.cacheCreate;
    return {
      totalCostUsd: a.cost,
      runCount: a.runs.size,
      numTurns: a.turns,
      inputTokens: a.input,
      outputTokens: a.output,
      cacheReadInputTokens: a.cacheRead,
      cacheCreationInputTokens: a.cacheCreate,
      cacheReadRate: denom > 0 ? a.cacheRead / denom : 0,
    };
  };
  const toStageCosts = (m) =>
    STAGES.map((s) => ({ stage: s, totalCostUsd: m[s] }));

  const total = newAcc();
  const stages = emptyStages();
  const dailyMap = new Map();
  const projects = new Map();
  const issues = new Map();

  const resolveStage = (rec, wfName) => {
    const hit = STAGES.find(
      (x) => x.toLowerCase() === rec.stage?.toLowerCase(),
    );
    if (hit) return hit;
    return STAGE_BY_WORKFLOW.find(([re]) => re.test(wfName))?.[1] ?? "Other";
  };

  const resolveTarget = (rec, headBranch) => {
    let issue = rec.issueNumber;
    let project = rec.parentIssueNumber;
    if (issue === undefined) {
      if (patternToRegex(branchPatterns.projectBase, "\\d+").test(headBranch)) {
        const base = extractIssueFromBranch(headBranch, [
          branchPatterns.projectBase,
        ]);
        if (base !== undefined) {
          issue = base;
          project = base;
        }
      } else {
        issue = extractIssueFromBranch(
          headBranch,
          [branchPatterns.issue, branchPatterns.childIssue].filter(Boolean),
        );
      }
    }
    if (issue === undefined) return null;
    if (project === undefined) project = parentOf.get(issue);
    if (project === undefined && projectSet.has(issue)) project = issue;
    return {
      issue,
      project: project ?? null,
      isProjectLevel: project === issue,
    };
  };

  for (const run of runs) {
    if (isExcludedWorkflow(run.workflowName)) continue;
    const t = Date.parse(run.createdAt);
    if (Number.isNaN(t)) continue;
    const date = new Date(t).toISOString().slice(0, 10);
    if (!isLifecycle) {
      if (fFrom && date < fFrom) continue;
      if (fTo && date > fTo) continue;
    }
    for (const rec of run.records) {
      const r = resolveTarget(rec, run.headBranch);
      if (!r) continue;
      if (fProject !== undefined && r.project !== fProject) continue;
      if (fIssue !== undefined && r.issue !== fIssue) continue;

      const stage = resolveStage(rec, run.workflowName);
      const cost = rec.totalCostUsd ?? 0;
      const targets = [total];
      stages[stage] += cost;
      if (r.project !== null) {
        const p = projects.get(r.project) ?? {
          acc: newAcc(),
          stages: emptyStages(),
        };
        projects.set(r.project, p);
        targets.push(p.acc);
        p.stages[stage] += cost;
      }
      if (!r.isProjectLevel) {
        const i = issues.get(r.issue) ?? { acc: newAcc(), project: r.project };
        issues.set(r.issue, i);
        targets.push(i.acc);
      }
      for (const a of targets) {
        a.cost += cost;
        a.runs.add(run.runId);
        a.turns += rec.numTurns ?? 0;
        a.input += rec.inputTokens ?? 0;
        a.output += rec.outputTokens ?? 0;
        a.cacheRead += rec.cacheReadInputTokens ?? 0;
        a.cacheCreate += rec.cacheCreationInputTokens ?? 0;
      }
      const d = dailyMap.get(date) ?? { cost: 0, runs: new Set() };
      d.cost += cost;
      d.runs.add(run.runId);
      dailyMap.set(date, d);
    }
  }

  const projectDtos = [...projects.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([n, p]) => ({
      projectNumber: n,
      totals: toTotals(p.acc),
      stages: toStageCosts(p.stages),
      issues: [...issues.entries()]
        .filter(([, i]) => i.project === n)
        .sort((a, b) => a[0] - b[0])
        .map(([num, i]) => ({ issueNumber: num, totals: toTotals(i.acc) })),
    }));
  const standalone = [...issues.entries()]
    .filter(([, i]) => i.project === null)
    .sort((a, b) => a[0] - b[0])
    .map(([num, i]) => ({ issueNumber: num, totals: toTotals(i.acc) }));
  const daily = [...dailyMap.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, d]) => ({
      date,
      totalCostUsd: d.cost,
      runCount: d.runs.size,
    }));
  const avg = (xs) =>
    xs.length === 0
      ? 0
      : xs.reduce((s, x) => s + x.totals.totalCostUsd, 0) / xs.length;
  const allIssues = [...projectDtos.flatMap((p) => p.issues), ...standalone];

  return {
    totals: toTotals(total),
    stages: toStageCosts(stages),
    daily,
    projects: projectDtos,
    standaloneIssues: standalone,
    projectAverageCostUsd: avg(projectDtos),
    issueAverageCostUsd: avg(allIssues),
  };
}

const esc = (s) =>
  String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
const usd = (v) => `$${v.toFixed(2)}`;
const csvCell = (v) => {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const safeJson = (v) =>
  JSON.stringify(v)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .split("\u2028")
    .join("\\u2028")
    .split("\u2029")
    .join("\\u2029");
const totalTokens = (t) =>
  t.inputTokens +
  t.outputTokens +
  t.cacheReadInputTokens +
  t.cacheCreationInputTokens;
const totalsCells = (t) => [
  t.totalCostUsd,
  t.runCount,
  t.numTurns,
  t.inputTokens,
  t.outputTokens,
  t.cacheReadInputTokens,
  t.cacheCreationInputTokens,
  t.cacheReadRate,
];

const renderJson = (result) => JSON.stringify(result);

function renderCsv(result, titles) {
  const rows = [];
  const add = (kind, project, issue, t) =>
    rows.push([
      kind,
      project,
      issue,
      issue === "" ? "" : (titles?.get(issue) ?? ""),
      ...totalsCells(t),
    ]);
  for (const p of result.projects) {
    add("project", p.projectNumber, "", p.totals);
    for (const i of p.issues)
      add("child", p.projectNumber, i.issueNumber, i.totals);
  }
  for (const i of result.standaloneIssues)
    add("standalone", "", i.issueNumber, i.totals);
  return [CSV_HEADER, ...rows]
    .map((r) => r.map((c) => csvCell(c)).join(","))
    .join("\r\n");
}

function renderHtml(result, titles) {
  const t = result.totals;
  const kpi = (label, v) =>
    `<div class="kpi">${esc(label)}<b>${esc(v)}</b></div>`;
  const kpis = [
    kpi("合計 (USD)", usd(t.totalCostUsd)),
    kpi("Project 平均", usd(result.projectAverageCostUsd)),
    kpi("Issue 平均", usd(result.issueAverageCostUsd)),
    kpi("総トークン", String(totalTokens(t))),
    kpi("キャッシュ読取率", `${(t.cacheReadRate * 100).toFixed(1)}%`),
  ].join("");

  const head = (cols) =>
    `<tr>${cols.map((c) => `<th class="s">${esc(c)}</th>`).join("")}</tr>`;
  const cells = (cost, runs, turns, tokens, sortable = false) => {
    const td = (shown, v) =>
      `<td${sortable ? ` data-v="${v}"` : ""}>${shown}</td>`;
    return [
      td(usd(cost), cost),
      td(String(runs), runs),
      td(String(turns), turns),
      td(String(tokens), tokens),
    ].join("");
  };
  const titleSuffix = (n) => {
    const tt = titles?.get(n);
    return tt === undefined ? "" : ` ${esc(tt)}`;
  };

  const pBody = result.projects
    .map((p) => {
      const n = p.projectNumber;
      const sum = p.issues.reduce(
        (a, i) => ({
          cost: a.cost + i.totals.totalCostUsd,
          runs: a.runs + i.totals.runCount,
          turns: a.turns + i.totals.numTurns,
          tokens: a.tokens + totalTokens(i.totals),
        }),
        { cost: 0, runs: 0, turns: 0, tokens: 0 },
      );
      const own = {
        cost: Math.max(0, p.totals.totalCostUsd - sum.cost),
        runs: Math.max(0, p.totals.runCount - sum.runs),
        turns: Math.max(0, p.totals.numTurns - sum.turns),
        tokens: Math.max(0, totalTokens(p.totals) - sum.tokens),
      };
      const child = (label, c) =>
        `<tr class="c" data-parent="${n}" hidden><td>${label}</td>${cells(c.cost, c.runs, c.turns, c.tokens)}</tr>`;
      return [
        `<tr class="p" data-id="${n}"><td>▶ #${n}${titleSuffix(n)}</td>${cells(p.totals.totalCostUsd, p.totals.runCount, p.totals.numTurns, totalTokens(p.totals))}</tr>`,
        child("親自身・統合 PR", own),
        ...p.issues.map((i) =>
          child(`子 #${i.issueNumber}${titleSuffix(i.issueNumber)}`, {
            cost: i.totals.totalCostUsd,
            runs: i.totals.runCount,
            turns: i.totals.numTurns,
            tokens: totalTokens(i.totals),
          }),
        ),
      ].join("");
    })
    .join("");
  const projectTable = `<table id="project-table"><thead>${head(["Project / 行", "USD", "Run", "ターン", "トークン"])}</thead><tbody>${pBody}</tbody></table>`;

  const iBody = result.standaloneIssues
    .map((i) => {
      const label = `#${i.issueNumber}${titleSuffix(i.issueNumber)}`;
      return `<tr><td data-v="${esc(label)}">${esc(label)}</td>${cells(i.totals.totalCostUsd, i.totals.runCount, i.totals.numTurns, totalTokens(i.totals), true)}</tr>`;
    })
    .join("");
  const issueTable = `<table id="issue-table"><thead>${head(["Issue", "USD", "Run", "ターン", "トークン"])}</thead><tbody>${iBody}</tbody></table>`;

  const stageTotal = result.stages.reduce((a, s) => a + s.totalCostUsd, 0);
  const seg = result.stages
    .map((s, i) => {
      const pct = stageTotal > 0 ? (s.totalCostUsd / stageTotal) * 100 : 0;
      return `<div style="width:${pct.toFixed(2)}%;background:${STAGE_COLORS[i % STAGE_COLORS.length]}" title="${esc(s.stage)}"></div>`;
    })
    .join("");
  const legend = result.stages
    .map(
      (s, i) =>
        `<span><span class="sw" style="background:${STAGE_COLORS[i % STAGE_COLORS.length]}"></span>${esc(s.stage)} ${usd(s.totalCostUsd)}</span>`,
    )
    .join("");
  const stageBlock = `<div class="bar">${seg}</div><p>${legend}</p>`;

  const w = 600;
  const h = 160;
  const max = Math.max(0, ...result.daily.map((d) => d.totalCostUsd));
  const bw = result.daily.length > 0 ? w / result.daily.length : w;
  const bars = result.daily
    .map((d, i) => {
      const v = d.totalCostUsd;
      const bh = max > 0 ? (v / max) * (h - 10) : 0;
      return `<rect x="${(i * bw + 1).toFixed(1)}" y="${(h - bh).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${bh.toFixed(1)}" fill="#2a6fdb"><title>${esc(d.date)}: ${usd(v)}</title></rect>`;
    })
    .join("");
  const dailySvg = `<svg role="img" aria-label="日次コスト推移" viewBox="0 0 ${w} ${h}" width="100%" height="${h}">${bars}</svg>`;

  const embedded = safeJson({
    csv: renderCsv(result, titles),
    json: renderJson(result),
  });
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>Cost Dashboard</title>
<style>${STYLE}</style></head><body>
<h1>Cost Dashboard</h1>
<section id="kpis" class="kpis">${kpis}</section>
<section id="daily"><h2>日次コスト推移</h2>${dailySvg}</section>
<section id="stages"><h2>工程別内訳</h2>${stageBlock}</section>
<section id="projects"><h2>Project</h2>${projectTable}</section>
<section id="issues"><h2>単体 Issue</h2>${issueTable}</section>
<section id="downloads"><button id="dl-csv" type="button">CSV ダウンロード</button><button id="dl-json" type="button">JSON ダウンロード</button></section>
<script id="data" type="application/json">${embedded}</script>
<script>${SCRIPT}</script>
</body></html>`;
}

function buildDateWindows(startIso, endIso, chunkDays = 14) {
  const windows = [];
  let cur = startIso;
  while (cur <= endIso) {
    const next = shiftDays(cur, chunkDays - 1);
    const winEnd = next < endIso ? next : endIso;
    windows.push(`${cur}..${winEnd}`);
    cur = shiftDays(winEnd, 1);
  }
  return windows;
}

function loadCachedRuns(jsonlPath) {
  const map = new Map();
  if (!existsSync(jsonlPath)) return map;
  for (const line of readFileSync(jsonlPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj?.repo === repoSlug && Number.isSafeInteger(obj.runId)) {
        map.set(obj.runId, obj);
      }
    } catch {
      // ignore corrupted line
    }
  }
  return map;
}

function saveCachedRuns(jsonlPath, existingOtherLines, repoMap) {
  const sorted = [...repoMap.values()].sort((a, b) => a.runId - b.runId);
  const lines = [
    ...existingOtherLines,
    ...sorted.map((entry) => JSON.stringify(entry)),
  ];
  const tmpPath = `${jsonlPath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, `${lines.join("\n")}\n`, "utf8");
  renameSync(tmpPath, jsonlPath);
}

function loadOtherRepoLines(jsonlPath) {
  if (!existsSync(jsonlPath)) return [];
  const keep = [];
  for (const line of readFileSync(jsonlPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj?.repo !== repoSlug) keep.push(trimmed);
    } catch {
      // skip
    }
  }
  return keep;
}

async function listCandidateRuns(windows) {
  let workflows = [];
  try {
    const wfRes = await ghJson(
      `repos/${repoOwner}/${repoName}/actions/workflows?per_page=100`,
    );
    if (Array.isArray(wfRes?.workflows) && wfRes.workflows.length > 0) {
      workflows = wfRes.workflows.filter((w) => !shouldSkipWorkflowDef(w));
    }
  } catch {
    workflows = [];
  }

  const statuses = ["success", "failure", "cancelled", "timed_out"];
  const queries = [];
  if (workflows.length > 0) {
    for (const wf of workflows) {
      for (const win of windows) {
        for (const st of statuses) {
          queries.push(
            `repos/${repoOwner}/${repoName}/actions/workflows/${wf.id}/runs?status=${st}&created=${win}`,
          );
        }
      }
    }
  } else {
    for (const win of windows) {
      queries.push(
        `repos/${repoOwner}/${repoName}/actions/runs?status=completed&created=${win}`,
      );
    }
  }

  const found = new Map();
  await mapLimit(queries, 8, async (baseQuery) => {
    for (let page = 1; page <= 10; page++) {
      const data = await ghJson(`${baseQuery}&per_page=100&page=${page}`);
      const list = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
      for (const r of list) {
        if (
          r &&
          Number.isSafeInteger(r.id) &&
          r.status === "completed" &&
          r.conclusion !== "skipped"
        ) {
          found.set(r.id, {
            runId: r.id,
            nodeId: r.node_id || "",
            createdAt: r.created_at || "",
            headBranch: r.head_branch || "",
            workflowName: r.name || r.path || "",
          });
        }
      }
      if (list.length < 100) break;
    }
  });
  return [...found.values()];
}

async function resolveJobsForRuns(uncachedRuns) {
  const jobsByRunId = new Map();
  const withNodeId = uncachedRuns.filter((r) => r.nodeId);
  const batches = [];
  for (let i = 0; i < withNodeId.length; i += 50) {
    batches.push(withNodeId.slice(i, i + 50));
  }
  await mapLimit(batches, 6, async (batch) => {
    try {
      const data = await ghGraphql(
        `query($ids: [ID!]!) {
          nodes(ids: $ids) {
            ... on WorkflowRun {
              databaseId
              checkSuite {
                checkRuns(first: 30) {
                  nodes { databaseId name conclusion }
                }
              }
            }
          }
        }`,
        { ids: batch.map((r) => r.nodeId) },
      );
      for (const node of data?.nodes ?? []) {
        if (!node || !Number.isSafeInteger(node.databaseId)) continue;
        const rawJobs = node.checkSuite?.checkRuns?.nodes ?? [];
        jobsByRunId.set(
          node.databaseId,
          rawJobs
            .filter(
              (j) =>
                j &&
                Number.isSafeInteger(j.databaseId) &&
                String(j.conclusion || "").toLowerCase() !== "skipped" &&
                !isNonClaudeJobName(j.name),
            )
            .map((j) => ({ id: j.databaseId, name: j.name || "" })),
        );
      }
    } catch {
      // Fall back to REST per-run jobs endpoint below
    }
  });

  const missing = uncachedRuns.filter((r) => !jobsByRunId.has(r.runId));
  await mapLimit(missing, 8, async (run) => {
    try {
      const res = await ghJson(
        `repos/${repoOwner}/${repoName}/actions/runs/${run.runId}/jobs?per_page=100`,
      );
      const list = Array.isArray(res?.jobs) ? res.jobs : [];
      jobsByRunId.set(
        run.runId,
        list
          .filter(
            (j) =>
              j &&
              Number.isSafeInteger(j.id) &&
              String(j.conclusion || "").toLowerCase() !== "skipped" &&
              !isNonClaudeJobName(j.name),
          )
          .map((j) => ({ id: j.id, name: j.name || "" })),
      );
    } catch {
      jobsByRunId.set(run.runId, []);
    }
  });
  return jobsByRunId;
}

function extractUsageLinesFromJobLog(rawLog) {
  let jobIssue = null;
  for (const line of rawLog.split(/\r?\n/)) {
    const m = /(?:^|\s)STAGE_ISSUE_NUMBER:\s*(\d+)\s*$/.exec(line);
    if (m) {
      const n = Number(m[1]);
      if (Number.isSafeInteger(n) && n > 0) {
        jobIssue = n;
        break;
      }
    }
  }
  const usageLines = [];
  for (const line of rawLog.split(/\r?\n/)) {
    if (!/^(?:\d{4}-\d{2}-\d{2}T\S+\s+)?\[claude-usage\]\s+prompt=/.test(line))
      continue;
    const idx = line.indexOf(PREFIX);
    let clean = line.slice(idx).trim();
    if (jobIssue !== null && !/(?:^|\s)issue=\d+(?:\s|$)/.test(clean)) {
      clean = `${clean} issue=${jobIssue}`;
    }
    usageLines.push(clean);
  }
  return usageLines;
}

async function fetchIssueMetadata(issueNumbers) {
  const titles = new Map();
  const parentMap = new Map();
  const unique = [...new Set(issueNumbers)].filter(
    (n) => Number.isSafeInteger(n) && n > 0,
  );
  for (let i = 0; i < unique.length; i += 40) {
    const batch = unique.slice(i, i + 40);
    const fields = batch
      .map(
        (n) =>
          `i${n}: issueOrPullRequest(number: ${n}) { ... on Issue { number title parent { number title } subIssues(first: 50) { nodes { number title } } } }`,
      )
      .join("\n");
    try {
      const data = await ghGraphql(
        `query($owner: String!, $name: String!) {
          repository(owner: $owner, name: $name) {
            ${fields}
          }
        }`,
        { owner: repoOwner, name: repoName },
        ["GraphQL-Features: sub_issues"],
      );
      const repoObj = data?.repository ?? {};
      for (const n of batch) {
        const node = repoObj[`i${n}`];
        if (!node || !Number.isSafeInteger(node.number)) continue;
        if (typeof node.title === "string") titles.set(node.number, node.title);
        if (node.parent && Number.isSafeInteger(node.parent.number)) {
          parentMap.set(node.number, node.parent.number);
          if (typeof node.parent.title === "string")
            titles.set(node.parent.number, node.parent.title);
        } else if (!parentMap.has(node.number)) {
          parentMap.set(node.number, null);
        }
        for (const sub of node.subIssues?.nodes ?? []) {
          if (sub && Number.isSafeInteger(sub.number)) {
            parentMap.set(sub.number, node.number);
            if (typeof sub.title === "string") titles.set(sub.number, sub.title);
          }
        }
      }
    } catch {
      // Continue with available relations/titles if GraphQL sub_issues fails
    }
  }
  const relations = [...parentMap.entries()].map(
    ([issueNumber, parentIssueNumber]) => ({
      issueNumber,
      parentIssueNumber,
    }),
  );
  return { titles, relations };
}

function openInBrowser(htmlPath) {
  const customOpener = (process.env.TOHEROS_BROWSER_OPENER || "").trim();
  let cmd = customOpener;
  let args = [htmlPath];
  if (!cmd) {
    if (process.platform === "darwin") {
      cmd = "open";
    } else if (process.platform === "win32") {
      cmd = "cmd";
      args = ["/c", "start", "", htmlPath];
    } else {
      cmd = "xdg-open";
    }
  }
  return new Promise((resolvePromise) => {
    try {
      const child = spawn(cmd, args, { stdio: "ignore", detached: !customOpener });
      child.on("error", () => resolvePromise(false));
      if (customOpener) {
        child.on("close", (code) => resolvePromise(code === 0));
      } else {
        child.unref();
        resolvePromise(true);
      }
    } catch {
      resolvePromise(false);
    }
  });
}

mkdirSync(cacheDir, { recursive: true });
const cacheFile = join(cacheDir, "runs.jsonl");
const otherRepoLines = loadOtherRepoLines(cacheFile);
const cachedRuns = loadCachedRuns(cacheFile);
const branchPatterns = loadBranchPatterns();

const fetchStart = lifecycle
  ? shiftDays(today, -89)
  : (filterFrom ?? shiftDays(filterTo || today, -89));
const fetchEnd = lifecycle ? today : (filterTo || today);
const windows = buildDateWindows(fetchStart, fetchEnd, 15);

const remoteRuns = await listCandidateRuns(windows);
const uncached = remoteRuns.filter((r) => !cachedRuns.has(r.runId));

if (uncached.length > 0) {
  const jobsByRunId = await resolveJobsForRuns(uncached);
  const jobTasks = [];
  for (const run of uncached) {
    for (const job of jobsByRunId.get(run.runId) ?? []) {
      jobTasks.push({ runId: run.runId, jobId: job.id });
    }
  }
  const linesByRunId = new Map(uncached.map((r) => [r.runId, []]));
  await mapLimit(jobTasks, 12, async ({ runId, jobId }) => {
    try {
      const log = await runGh([
        "api",
        `repos/${repoOwner}/${repoName}/actions/jobs/${jobId}/logs`,
      ]);
      const extracted = extractUsageLinesFromJobLog(log);
      if (extracted.length > 0) {
        linesByRunId.get(runId).push(...extracted);
      }
    } catch {
      // Expired or unavailable job log (>90d retention)
    }
  });
  for (const run of uncached) {
    cachedRuns.set(run.runId, {
      repo: repoSlug,
      runId: run.runId,
      createdAt: run.createdAt,
      headBranch: run.headBranch,
      workflowName: run.workflowName,
      lines: linesByRunId.get(run.runId) ?? [],
    });
  }
  saveCachedRuns(cacheFile, otherRepoLines, cachedRuns);
}

const parsedRuns = [];
const candidateIssues = new Set();
if (projectOpt !== undefined) candidateIssues.add(projectOpt);
if (issueOpt !== undefined) candidateIssues.add(issueOpt);

for (const entry of cachedRuns.values()) {
  const records = (entry.lines ?? [])
    .map((l) => parseClaudeUsageLine(l))
    .filter(Boolean);
  if (records.length === 0) continue;
  const t = Date.parse(entry.createdAt);
  if (!Number.isNaN(t) && !lifecycle) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (filterFrom && d < filterFrom) continue;
    if (filterTo && d > filterTo) continue;
  }
  parsedRuns.push({
    runId: entry.runId,
    createdAt: entry.createdAt,
    headBranch: entry.headBranch,
    workflowName: entry.workflowName,
    records,
  });
  for (const rec of records) {
    if (rec.issueNumber) candidateIssues.add(rec.issueNumber);
    if (rec.parentIssueNumber) candidateIssues.add(rec.parentIssueNumber);
  }
  const branchIssue = extractIssueFromBranch(entry.headBranch, [
    branchPatterns.projectBase,
    branchPatterns.issue,
    branchPatterns.childIssue,
  ]);
  if (branchIssue) candidateIssues.add(branchIssue);
}

const { titles, relations } = await fetchIssueMetadata([...candidateIssues]);

const result = aggregate({
  runs: parsedRuns,
  relations,
  branchPatterns,
  filter: {
    from: filterFrom,
    to: filterTo,
    project: projectOpt,
    issue: issueOpt,
  },
});

const htmlPath = join(cacheDir, "cost-dashboard.html");
const csvPath = join(cacheDir, "cost-dashboard.csv");
const jsonPath = join(cacheDir, "cost-dashboard.json");

writeFileSync(htmlPath, renderHtml(result, titles), "utf8");
writeFileSync(csvPath, renderCsv(result, titles), "utf8");
writeFileSync(jsonPath, renderJson(result), "utf8");

const scopeLabel =
  projectOpt !== undefined
    ? `project=#${projectOpt} (lifecycle)`
    : issueOpt !== undefined
      ? `issue=#${issueOpt} (lifecycle)`
      : `${filterFrom || "*"}..${filterTo || "*"}`;
console.log(
  `[cost-dashboard] repo=${repoSlug} scope=${scopeLabel} fetched_runs=${uncached.length} cached_runs=${cachedRuns.size - uncached.length}`,
);
console.log(
  `[cost-dashboard] total_usd=${usd(result.totals.totalCostUsd)} runs=${result.totals.runCount} projects=${result.projects.length} standalone_issues=${result.standaloneIssues.length}`,
);
console.log(`[cost-dashboard] html=${htmlPath}`);
console.log(`[cost-dashboard] csv=${csvPath}`);
console.log(`[cost-dashboard] json=${jsonPath}`);

if (!noOpen) {
  await openInBrowser(htmlPath);
}
EOF
