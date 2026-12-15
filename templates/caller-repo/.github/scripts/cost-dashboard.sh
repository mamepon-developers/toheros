#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   ./.github/scripts/cost-dashboard.sh [options] [owner/repo]
#
# Options:
#   --from YYYY-MM-DD             Start execution date (UTC, inclusive)
#   --to YYYY-MM-DD               End execution date (UTC, inclusive)
#   --days N                      Past N days ending at --to or today (default: 30)
#   --project N                   Parent Project Issue number (lifecycle cumulative total)
#   --issue N                     Issue number (lifecycle cumulative total)
#   --repo owner/repo             Target GitHub repository (defaults to current gh repo)
#   --cache-dir DIR               Cache & output directory (default: .cache/toheros-cost)
#   --anthropic-admin-key KEY     Anthropic Admin API key (or env ANTHROPIC_ADMIN_API_KEY)
#   --no-predict                  Disable missing-period statistical / Anthropic API imputation
#   --no-open                     Do not open the generated HTML dashboard in a browser
#   -h, --help                    Show this help message
#
# Collects [claude-usage] lines from completed GitHub Actions workflow runs,
# Pull Request / commit activity, and Issue completion states via `gh api`,
# optionally calibrates with Anthropic Organization Usage & Cost API when
# `ANTHROPIC_ADMIN_API_KEY` is provided (otherwise imputes missing historical
# periods from measured [claude-usage] baselines), caches under
# `.cache/toheros-cost/`, and generates a standalone HTML dashboard plus CSV/JSON.
#
# Prerequisites:
#   `gh` CLI (authenticated with `repo` read access) and `node` (>= 20).

usage() {
  cat <<'USAGE'
Usage: cost-dashboard.sh [options] [owner/repo]

Options:
  --from YYYY-MM-DD             Start execution date (UTC, inclusive)
  --to YYYY-MM-DD               End execution date (UTC, inclusive)
  --days N                      Past N days ending at --to or today (default: 30)
  --project N                   Parent Project Issue number (lifecycle cumulative)
  --issue N                     Issue number (lifecycle cumulative)
  --repo owner/repo             Target GitHub repository
  --cache-dir DIR               Cache & output directory (default: .cache/toheros-cost)
  --anthropic-admin-key KEY     Anthropic Admin API key (or ANTHROPIC_ADMIN_API_KEY)
  --no-predict                  Disable missing-period imputation
  --no-open                     Skip opening the HTML dashboard in a browser
  -h, --help                    Show this help message
USAGE
}

OPT_FROM=""
OPT_TO=""
OPT_DAYS=""
OPT_PROJECT=""
OPT_ISSUE=""
OPT_REPO="${TOHEROS_COST_REPO:-}"
OPT_CACHE_DIR="${TOHEROS_COST_CACHE_DIR:-.cache/toheros-cost}"
OPT_ADMIN_KEY="${ANTHROPIC_ADMIN_API_KEY:-}"
OPT_NO_PREDICT="0"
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
    --anthropic-admin-key)
      [ $# -ge 2 ] || { echo "Error: --anthropic-admin-key requires a key" >&2; exit 1; }
      OPT_ADMIN_KEY="$2"; shift 2 ;;
    --anthropic-admin-key=*)
      OPT_ADMIN_KEY="${1#*=}"; shift ;;
    --no-predict)
      OPT_NO_PREDICT="1"; shift ;;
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

export OPT_FROM OPT_TO OPT_DAYS OPT_PROJECT OPT_ISSUE OPT_REPO OPT_CACHE_DIR OPT_ADMIN_KEY OPT_NO_PREDICT OPT_NO_OPEN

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
const PULLS_SCHEMA_VERSION = 2;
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
  [/implement/i, "Implement"],
  [/review/i, "Review"],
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
const DEFAULT_BASELINES = {
  implementAgent: {
    cost: 0.28,
    turns: 12,
    input: 24,
    output: 12500,
    cacheRead: 540000,
    cacheCreate: 42000,
  },
  reviseAgent: {
    cost: 0.21,
    turns: 9,
    input: 18,
    output: 9000,
    cacheRead: 390000,
    cacheCreate: 32000,
  },
  Spec: {
    cost: 0.042,
    turns: 2,
    input: 6,
    output: 2600,
    cacheRead: 42000,
    cacheCreate: 24000,
  },
  Decompose: {
    cost: 0.145,
    turns: 4,
    input: 6,
    output: 8800,
    cacheRead: 34000,
    cacheCreate: 22000,
  },
  Review: {
    cost: 0.024,
    turns: 1,
    input: 4,
    output: 1100,
    cacheRead: 25000,
    cacheCreate: 18000,
  },
};

const DEFAULT_STAGE_DURATION_SEC = {
  Decompose: 120,
  Spec: 75,
  Implement: 180,
  Review: 60,
  Revise: 150,
  Other: 60,
};

const STYLE = `:root{--fg:#111827;--muted:#64748b;--card:#f8fafc;--border:#e2e8f0;--c-lines:#dc2626;--c-prs:#10b981;--c-commits:#8b5cf6;--c-cost:#d97706;--c-uncached:#2563eb;--c-cached:#0891b2;--c-hit:#0d9488;--c-ai-only:#2563eb;--c-ai-rev:#10b981;--c-both:#f59e0b;--c-human:#64748b;--c-st-dec:#2a6fdb;--c-st-spec:#e08a1e;--c-st-impl:#2f9e6f;--c-st-rev:#9b59b6;--c-st-revis:#d64550;--c-st-oth:#7f8c8d}
body{font-family:system-ui,-apple-system,sans-serif;margin:20px 24px;color:var(--fg);background:#fff}
.topbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.title-grp{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.topbar h1{margin:0;font-size:22px}
.period-pill{font-size:13px;padding:3px 10px;border-radius:6px;background:var(--card);border:1px solid var(--border);color:var(--fg)}
.period-lbl{color:var(--muted);font-family:system-ui,-apple-system,sans-serif;margin-right:6px}
.diff-sub{font-size:11px;color:var(--muted);margin-left:3px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(155px,1fr));gap:10px;margin-bottom:18px}
.kpi{border:1px solid var(--border);border-radius:8px;padding:9px 13px;background:var(--card);min-width:0}
.kpi-lbl{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kpi b{display:block;font-size:18px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kpi-sub{display:block;font-size:11px;color:var(--muted);margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pos{color:#059669}.neg{color:#e11d48}
.cgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(500px,1fr));gap:16px;margin:12px 0 20px}
.ccard{border:1px solid var(--border);border-radius:10px;padding:12px 14px;background:#fff;min-width:0}
.chead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-bottom:8px;border-bottom:1px solid var(--border);font-size:12px}
.ctitle{font-weight:600;font-size:13px;color:var(--fg);margin-right:4px}
.tgrp{display:inline-flex;border:1px solid var(--border);background:var(--card);border-radius:6px;padding:2px;gap:2px}
.tbtn{border:0;background:transparent;padding:2px 8px;border-radius:4px;font-size:12px;cursor:pointer;color:var(--muted);margin:0}
.tbtn.on{background:#1e293b;color:#fff;font-weight:500}
.cleg{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.lbtn{border:0;background:transparent;padding:0;margin:0;display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;color:var(--fg)}
.lbtn.off{opacity:.42;text-decoration:line-through;color:var(--muted)}
.ckpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding:8px 0;border-bottom:1px solid var(--border);font-size:12px}
.ckpis-5{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;padding:8px 0;border-bottom:1px solid var(--border);font-size:12px}
.ckpis-6{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;padding:8px 0;border-bottom:1px solid var(--border);font-size:12px}
.ckpi-lbl{display:flex;align-items:center;justify-content:space-between;gap:4px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ckpi-val{font-size:14px;font-weight:600;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ckpi-sub{font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.badge{font-size:11px;padding:1px 6px;border-radius:4px;background:var(--card);border:1px solid var(--border);color:var(--fg);flex-shrink:0}
.cwrap{width:100%;min-width:0;position:relative;padding-top:6px}
.tgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:stretch;margin:12px 0 20px}
.tcard{border:1px solid var(--border);border-radius:10px;padding:12px 14px;background:#fff;height:460px;display:flex;flex-direction:column;box-sizing:border-box;min-width:0}
.tcard h2{margin:0 0 8px;font-size:15px;flex-shrink:0;display:flex;align-items:center;justify-content:space-between}
.tscroll{flex:1;min-height:0;overflow-y:auto;overflow-x:auto;border-top:1px solid var(--border)}
table{border-collapse:collapse;width:100%;margin:0;font-size:13px}
thead th{position:sticky;top:0;background:#fff;z-index:1;box-shadow:0 1px 0 var(--border)}
th,td{border-bottom:1px solid var(--border);padding:6px 8px;text-align:right}
th:first-child,td:first-child,td.t{text-align:left}
th.s{cursor:pointer;user-select:none}
tr.p{cursor:pointer;background:#f4f6fb}
tr.c td:first-child{padding-left:26px}
a.ilink{color:#2563eb;text-decoration:none;font-weight:600}
a.ilink:hover{text-decoration:underline}
button{margin-right:8px}[hidden]{display:none}
@media(max-width:860px){.cgrid,.tgrid{grid-template-columns:1fr}.ckpis,.ckpis-5{grid-template-columns:repeat(2,minmax(0,1fr))}.ckpis-6{grid-template-columns:repeat(3,minmax(0,1fr))}}`;

const SCRIPT = `(function(){
function dl(n,t,m){var a=document.createElement("a");a.href=URL.createObjectURL(new Blob([t],{type:m}));a.download=n;a.click();}
var d=JSON.parse(document.getElementById("data").textContent);
document.getElementById("dl-csv").onclick=function(){dl("cost-dashboard.csv",d.csv,"text/csv");};
document.getElementById("dl-json").onclick=function(){dl("cost-dashboard.json",d.json,"application/json");};
document.querySelectorAll("tr.p").forEach(function(r){r.onclick=function(){
var id=r.getAttribute("data-id");document.querySelectorAll('tr.c[data-parent="'+id+'"]').forEach(function(c){c.hidden=!c.hidden;});};});
document.querySelectorAll("th.s").forEach(function(h){h.onclick=function(){
var t=h.closest("table"),i=Array.prototype.indexOf.call(h.parentNode.children,h),dir=h.getAttribute("data-dir")==="asc"?-1:1;
h.setAttribute("data-dir",dir===1?"asc":"desc");var b=t.tBodies[0],allRows=Array.prototype.slice.call(b.rows);
var parents=allRows.filter(function(r){return !r.classList.contains("c");});
parents.sort(function(x,y){var a=x.cells[i].getAttribute("data-v")||"",c=y.cells[i].getAttribute("data-v")||"",n=Number(a),m=Number(c);
return (a===""||c===""||isNaN(n)||isNaN(m)?a.localeCompare(c):n-m)*dir;});
parents.forEach(function(r){b.appendChild(r);var pid=r.getAttribute("data-id");if(pid){allRows.forEach(function(cr){if(cr.classList.contains("c")&&cr.getAttribute("data-parent")===pid)b.appendChild(cr);});}});};});

var raw=Array.isArray(d.dailyActivity)?d.dailyActivity:[];
var basisState={basis:"est"};
var redrawFns=[];
function fmtInt(n){return Math.round(n).toLocaleString("ja-JP");}
function fmtShort(n){
  if(n===0)return "0";
  if(n>=1e6)return (n/1e6).toFixed(n%1e6===0?0:1)+"M";
  if(n>=1e3)return (n/1e3).toFixed(n%1e3===0?0:1)+"k";
  return String(Math.round(n));
}
function fmtDur(sec){
  var s=Math.max(0,Math.round(sec));
  if(s===0)return "0秒";
  if(s<60)return s+"秒";
  if(s<3600){var m=Math.floor(s/60),r=s%60;return r>0?m+"分"+r+"秒":m+"分";}
  var h=Math.floor(s/3600),mm=Math.round((s%3600)/60);
  if(mm===60){h+=1;mm=0;}
  return mm>0?h+"時間"+mm+"分":h+"時間";
}
function fmtDurAxis(sec){
  var s=Math.round(sec);
  if(s<=0)return "0";
  if(s>=3600){var h=s/3600;return (Number.isInteger(h)?h:h.toFixed(1))+"h";}
  if(s>=60){var m=s/60;return (Number.isInteger(m)?m:m.toFixed(1))+"m";}
  return s+"s";
}
function niceCeil(maxV,isFloat){
  if(!(maxV>0))return 4;
  var stepRaw=maxV/4,mag=Math.pow(10,Math.floor(Math.log10(stepRaw))),norm=stepRaw/mag;
  var mult=norm<=1?1:norm<=1.5?1.5:norm<=2?2:norm<=2.5?2.5:norm<=5?5:10;
  var step=mult*mag;
  if(!isFloat&&step<1)step=1;
  return step*4;
}
function niceTimeCeil(maxSec){
  if(!(maxSec>0))return 240;
  var steps=[15,30,60,120,300,600,900,1800,3600,7200,10800,14400,21600,28800,43200,86400];
  for(var i=0;i<steps.length;i++){if(steps[i]*4>=maxSec)return steps[i]*4;}
  return niceCeil(maxSec,false);
}
function swatchHtml(shape,color,on){
  var op=on?1:0.3;
  if(shape==="diamond")return '<span style="display:inline-block;width:8px;height:8px;transform:rotate(45deg);background:'+color+';opacity:'+op+'"></span>';
  if(shape==="circle")return '<span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:'+color+';opacity:'+op+'"></span>';
  return '<span style="display:inline-block;width:10px;height:8px;border-radius:2px;background:'+color+';opacity:'+(on?(shape==="bar"?0.75:1):0.3)+'"></span>';
}
function renderDateTicks(dates,xAt,stepX,padL,plotW,W,H,activeIdx){
  var n=dates.length;if(n===0)return "";
  var minGap=44,halfW=18,maxRight=Math.min(W-halfW-2,padL+plotW+4-halfW);
  var stride=Math.max(1,Math.ceil(minGap/Math.max(1,stepX)));
  var out="",hiX=null;
  if(activeIdx!==null&&activeIdx>=0&&activeIdx<n){
    hiX=Math.min(Math.min(W-halfW-2,padL+plotW-halfW+4),Math.max(padL+halfW-6,xAt(activeIdx)));
  }
  var lastX=-1e9;
  for(var i=0;i<n;i++){
    if(i===activeIdx)continue;
    if(i%stride!==0)continue;
    var cx=xAt(i);
    if(cx>maxRight)continue;
    if(cx-lastX<minGap)continue;
    if(hiX!==null&&Math.abs(cx-hiX)<minGap)continue;
    lastX=cx;
    out+='<text x="'+cx.toFixed(1)+'" y="'+(H-7)+'" text-anchor="middle" font-size="11" font-weight="400" fill="var(--muted)" class="mono">'+dates[i]+'</text>';
  }
  if(hiX!==null){
    out+='<text x="'+hiX.toFixed(1)+'" y="'+(H-7)+'" text-anchor="middle" font-size="11" font-weight="600" fill="var(--fg)" class="mono">'+dates[activeIdx]+'</text>';
  }
  return out;
}

function pickRow(r){
  var m=basisState.basis==="log";
  return {
    date:r.date,
    prs:r.pullRequestCount||0,prsLeaf:r.leafPullRequestCount||0,prsProj:r.projectPullRequestCount||0,
    commits:r.commitCount||0,add:r.additions||0,del:r.deletions||0,lines:r.changedLines||0,
    cost:m?(r.measuredCostUsd??r.totalCostUsd??0):(r.totalCostUsd||0),
    runs:m?(r.measuredRunCount??r.runCount??0):(r.runCount||0),
    uncached:m?(r.measuredUncachedTokens??r.uncachedTokens??0):(r.uncachedTokens||0),
    inp:m?(r.measuredInputTokens??r.inputTokens??0):(r.inputTokens||0),
    out:m?(r.measuredOutputTokens??r.outputTokens??0):(r.outputTokens||0),
    cached:m?(r.measuredCachedTokens??r.cachedTokens??0):(r.cachedTokens||0),
    cread:m?(r.measuredCacheReadInputTokens??r.cacheReadInputTokens??0):(r.cacheReadInputTokens||0),
    ccreate:m?(r.measuredCacheCreationInputTokens??r.cacheCreationInputTokens??0):(r.cacheCreationInputTokens||0),
    stDec:m?(r.measuredStageDecomposeUsd??r.stageDecomposeUsd??0):(r.stageDecomposeUsd||0),
    stSpec:m?(r.measuredStageSpecUsd??r.stageSpecUsd??0):(r.stageSpecUsd||0),
    stImpl:m?(r.measuredStageImplementUsd??r.stageImplementUsd??0):(r.stageImplementUsd||0),
    stRev:m?(r.measuredStageReviewUsd??r.stageReviewUsd??0):(r.stageReviewUsd||0),
    stRevis:m?(r.measuredStageReviseUsd??r.stageReviseUsd??0):(r.stageReviseUsd||0),
    stOth:m?(r.measuredStageOtherUsd??r.stageOtherUsd??0):(r.stageOtherUsd||0),
    ltDec:m?(r.measuredStageDecomposeSec??r.stageDecomposeSec??0):(r.stageDecomposeSec||0),
    ltSpec:m?(r.measuredStageSpecSec??r.stageSpecSec??0):(r.stageSpecSec||0),
    ltImpl:m?(r.measuredStageImplementSec??r.stageImplementSec??0):(r.stageImplementSec||0),
    ltRev:m?(r.measuredStageReviewSec??r.stageReviewSec??0):(r.stageReviewSec||0),
    ltRevis:m?(r.measuredStageReviseSec??r.stageReviseSec??0):(r.stageReviseSec||0),
    ltOth:m?(r.measuredStageOtherSec??r.stageOtherSec??0):(r.stageOtherSec||0),
    prAiOnlyCount:r.prAiOnlyCount||0,
    prAiDevHumanReviewCount:r.prAiDevHumanReviewCount||0,
    prAiAndHumanDevCount:r.prAiAndHumanDevCount||0,
    prHumanOnlyCount:r.prHumanOnlyCount||0
  };
}

function syncTopBasis(){
  document.querySelectorAll("button[data-basis]").forEach(function(b){
    b.className="tbtn"+(b.getAttribute("data-basis")===basisState.basis?" on":"");
  });
  var kmeta=d.kpiMeta;
  if(kmeta){
    var src=basisState.basis==="log"?kmeta.measured:kmeta.estimated;
    var elCost=document.getElementById("top-kpi-cost");
    var elTok=document.getElementById("top-kpi-tokens");
    var elRate=document.getElementById("top-kpi-rate");
    if(elCost)elCost.textContent="$"+src.cost.toFixed(2);
    if(elTok)elTok.textContent=fmtInt(src.tokens);
    if(elRate)elRate.textContent=(src.rate*100).toFixed(1)+"%";
  }
  redrawFns.forEach(function(fn){fn();});
}
document.querySelectorAll("button[data-basis]").forEach(function(b){
  b.onclick=function(){basisState.basis=b.getAttribute("data-basis");syncTopBasis();};
});

function mountActivityChart(cfg){
  var root=document.getElementById(cfg.id);
  if(!root)return;
  var st={mode:"daily",active:null,pinned:null,vis:{metric:true,lines:true,prs:true,commits:true}};
  var series=[
    {key:"metric",label:cfg.metricLabel,color:cfg.metricColor,shape:"bar"},
    {key:"lines",label:"変更行数",color:"var(--c-lines)",shape:"diamond"},
    {key:"prs",label:"PR数",color:"var(--c-prs)",shape:"circle"},
    {key:"commits",label:"コミット数",color:"var(--c-commits)",shape:"square"}
  ];
  root.innerHTML='<div class="chead"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="ctitle">'+cfg.title+'</span><div class="tgrp"><button type="button" data-m="daily" class="tbtn on">日次</button><button type="button" data-m="cum" class="tbtn">累計</button></div></div><div class="cleg"></div></div>'
    +'<div class="ckpis">'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("bar",cfg.metricColor,true)+' '+cfg.metricLabel+'</span></div><div class="ckpi-val mono" data-k="metric">—</div><div class="ckpi-sub mono" data-k="metric-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("diamond","var(--c-lines)",true)+' コード変更行数</span></div><div class="ckpi-val mono" data-k="lines">—</div><div class="ckpi-sub mono" data-k="lines-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("circle","var(--c-prs)",true)+' PR作成数</span></div><div class="ckpi-val mono" data-k="prs">—</div><div class="ckpi-sub mono" data-k="prs-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("square","var(--c-commits)",true)+' コミット数</span><span class="badge mono" data-k="badge">全期間計</span></div><div class="ckpi-val mono" data-k="commits">—</div><div class="ckpi-sub mono" data-k="commits-sub">—</div></div>'
    +'</div><div class="cwrap"></div>';

  var legEl=root.querySelector(".cleg"),wrap=root.querySelector(".cwrap");
  root.querySelectorAll("button[data-m]").forEach(function(b){
    b.onclick=function(){st.mode=b.getAttribute("data-m");draw();};
  });

  function buildRows(){
    var c={prs:0,prsLeaf:0,prsProj:0,commits:0,add:0,del:0,lines:0,cost:0,runs:0,uncached:0,inp:0,out:0,cached:0,cread:0,ccreate:0};
    return raw.map(function(rawItem){
      var r=pickRow(rawItem);
      c.prs+=r.prs;c.prsLeaf+=r.prsLeaf;c.prsProj+=r.prsProj;
      c.commits+=r.commits;c.add+=r.add;c.del+=r.del;c.lines+=r.lines;
      c.cost+=r.cost;c.runs+=r.runs;
      c.uncached+=r.uncached;c.inp+=r.inp;c.out+=r.out;
      c.cached+=r.cached;c.cread+=r.cread;c.ccreate+=r.ccreate;
      var src=st.mode==="daily"?r:{...c};
      return {...src,date:rawItem.date.slice(5).replace("-","/"),fullDate:rawItem.date,metric:cfg.getVal(src)};
    });
  }

  function totalsRow(){
    var c={prs:0,prsLeaf:0,prsProj:0,commits:0,add:0,del:0,lines:0,cost:0,runs:0,uncached:0,inp:0,out:0,cached:0,cread:0,ccreate:0};
    raw.forEach(function(rawItem){
      var r=pickRow(rawItem);
      c.prs+=r.prs;c.prsLeaf+=r.prsLeaf;c.prsProj+=r.prsProj;
      c.commits+=r.commits;c.add+=r.add;c.del+=r.del;c.lines+=r.lines;
      c.cost+=r.cost;c.runs+=r.runs;
      c.uncached+=r.uncached;c.inp+=r.inp;c.out+=r.out;
      c.cached+=r.cached;c.cread+=r.cread;c.ccreate+=r.ccreate;
    });
    c.metric=cfg.getVal(c);
    return c;
  }

  function draw(){
    root.querySelectorAll("button[data-m]").forEach(function(b){
      b.className="tbtn"+(b.getAttribute("data-m")===st.mode?" on":"");
    });
    legEl.innerHTML=series.map(function(s){
      var on=st.vis[s.key];
      return '<button type="button" data-s="'+s.key+'" class="lbtn'+(on?"":" off")+'">'+swatchHtml(s.shape,s.color,on)+'<span>'+s.label+'</span></button>';
    }).join("");
    legEl.querySelectorAll("button[data-s]").forEach(function(b){
      b.onclick=function(){var k=b.getAttribute("data-s");st.vis[k]=!st.vis[k];draw();};
    });

    var rows=buildRows(),idx=st.active!==null?st.active:st.pinned;
    var cur=idx!==null&&rows[idx]?rows[idx]:totalsRow();
    var badge=idx!==null&&rows[idx]?(st.mode==="cum"?"〜"+rows[idx].date+"累計":rows[idx].date):"全期間計";
    root.querySelector('[data-k="badge"]').textContent=badge;
    root.querySelector('[data-k="metric"]').textContent=cfg.fmtKpi(cur.metric);
    root.querySelector('[data-k="metric-sub"]').textContent=cfg.fmtSub(cur);
    root.querySelector('[data-k="lines"]').textContent=fmtInt(cur.lines)+" 行";
    root.querySelector('[data-k="lines-sub"]').textContent="+"+fmtInt(cur.add)+" / -"+fmtInt(cur.del);
    root.querySelector('[data-k="prs"]').textContent=fmtInt(cur.prs)+" 件";
    root.querySelector('[data-k="prs-sub"]').textContent="実装 "+fmtInt(cur.prsLeaf)+" · 統合 "+fmtInt(cur.prsProj);
    root.querySelector('[data-k="commits"]').textContent=fmtInt(cur.commits)+" 件";
    root.querySelector('[data-k="commits-sub"]').textContent="重複排除SHA計";

    var W=Math.max(300,Math.floor(wrap.clientWidth||540)),compact=W<460,H=232;
    var padL=compact?46:54,padR=compact?68:92,padT=16,padB=28,plotW=Math.max(100,W-padL-padR),plotH=H-padT-padB;
    if(rows.length===0){
      wrap.innerHTML='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'"><text x="'+(W/2)+'" y="'+(H/2)+'" text-anchor="middle" font-size="12" fill="var(--muted)">対象期間のデータがありません</text></svg>';
      return;
    }
    var rawMax=cfg.scaleKeys?Math.max.apply(null,rows.map(function(r){return Math.max.apply(null,cfg.scaleKeys.map(function(k){return r[k]||0;}));})):Math.max.apply(null,rows.map(function(r){return r.metric;}));
    var maxMetric=niceCeil(rawMax,cfg.isFloat);
    var maxCount=niceCeil(Math.max.apply(null,rows.map(function(r){return Math.max(r.prs,r.commits);})),false);
    var maxLines=niceCeil(Math.max.apply(null,rows.map(function(r){return r.lines;})),false);
    var n=rows.length,stepX=plotW/n;
    var xAt=function(i){return padL+stepX*(i+0.5);};
    var yOf=function(v,m){return padT+plotH*(1-Math.min(v,m)/m);};

    var svg='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" style="display:block;overflow:visible">';
    svg+='<text x="'+(padL-4)+'" y="'+(padT-4)+'" text-anchor="end" font-size="11" fill="'+cfg.metricColor+'">'+cfg.unitLabel+'</text>';
    svg+='<text x="'+(W-padR+6)+'" y="'+(padT-4)+'" text-anchor="start" font-size="11" fill="var(--muted)">'+(compact?"件 / 行":"件数 · 変更行数")+'</text>';
    for(var s=0;s<=4;s++){
      var frac=s/4,y=(padT+plotH*(1-frac)).toFixed(1);
      var mStr=cfg.fmtAxis(maxMetric*frac),cVal=Math.round(maxCount*frac),lStr=fmtShort(maxLines*frac);
      var rStr=compact?(cVal+"/"+lStr):(cVal+"件 · "+lStr+"行");
      svg+='<line x1="'+padL+'" y1="'+y+'" x2="'+(W-padR)+'" y2="'+y+'" stroke="var(--border)" stroke-width="1"'+(s===0?"":' stroke-dasharray="3,3"')+'/>';
      svg+='<text x="'+(padL-6)+'" y="'+(+y+4)+'" text-anchor="end" font-size="11" fill="var(--muted)" class="mono">'+mStr+'</text>';
      svg+='<text x="'+(W-padR+6)+'" y="'+(+y+4)+'" text-anchor="start" font-size="11" fill="var(--muted)" class="mono">'+rStr+'</text>';
    }
    if(idx!==null&&rows[idx]){
      svg+='<rect x="'+(padL+stepX*idx).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+plotH+'" fill="#0f172a" fill-opacity="0.05" rx="3"/>';
    }
    if(st.vis.metric){
      var barW=Math.max(6,Math.min(26,stepX*0.56));
      rows.forEach(function(r,i){
        if(r.metric<=0)return;
        var x=xAt(i)-barW/2,yy=yOf(r.metric,maxMetric),hh=Math.max(2,padT+plotH-yy),hi=idx===i;
        svg+='<rect x="'+x.toFixed(1)+'" y="'+yy.toFixed(1)+'" width="'+barW.toFixed(1)+'" height="'+hh.toFixed(1)+'" rx="2" fill="'+cfg.metricColor+'" fill-opacity="'+(hi?0.52:0.28)+'" stroke="'+cfg.metricColor+'" stroke-width="'+(hi?1.6:1.1)+'"/>';
      });
    }
    function poly(pts,col,w){
      var dStr=pts.map(function(p,i){return (i===0?"M":"L")+p[0].toFixed(1)+","+p[1].toFixed(1);}).join(" ");
      return '<path d="'+dStr+'" fill="none" stroke="'+col+'" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round"/>';
    }
    if(st.vis.prs){
      var p1=rows.map(function(r,i){return [xAt(i),yOf(r.prs,maxCount)];});
      svg+=poly(p1,"var(--c-prs)",2);
      p1.forEach(function(p,i){svg+='<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="'+(idx===i?4.6:3.1)+'" fill="var(--c-prs)" stroke="#fff" stroke-width="1.2"/>';});
    }
    if(st.vis.commits){
      var p2=rows.map(function(r,i){return [xAt(i),yOf(r.commits,maxCount)];});
      svg+=poly(p2,"var(--c-commits)",2);
      p2.forEach(function(p,i){var sz=idx===i?7.6:5.4;svg+='<rect x="'+(p[0]-sz/2).toFixed(1)+'" y="'+(p[1]-sz/2).toFixed(1)+'" width="'+sz+'" height="'+sz+'" rx="1" fill="var(--c-commits)" stroke="#fff" stroke-width="1.1"/>';});
    }
    if(st.vis.lines){
      var p3=rows.map(function(r,i){return [xAt(i),yOf(r.lines,maxLines)];});
      svg+=poly(p3,"var(--c-lines)",2.4);
      p3.forEach(function(p,i){var sz=idx===i?8:5.6;svg+='<rect x="'+(p[0]-sz/2).toFixed(1)+'" y="'+(p[1]-sz/2).toFixed(1)+'" width="'+sz+'" height="'+sz+'" transform="rotate(45 '+p[0].toFixed(1)+' '+p[1].toFixed(1)+')" fill="var(--c-lines)" stroke="#fff" stroke-width="1.1"/>';});
    }
    svg+=renderDateTicks(rows.map(function(r){return r.date;}),xAt,stepX,padL,plotW,W,H,idx);
    rows.forEach(function(_,i){
      svg+='<rect data-idx="'+i+'" x="'+(padL+stepX*i).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+(plotH+padB)+'" fill="transparent" style="cursor:pointer"/>';
    });
    svg+='</svg>';
    wrap.innerHTML=svg;
    wrap.querySelectorAll("rect[data-idx]").forEach(function(el){
      var i=Number(el.getAttribute("data-idx"));
      el.addEventListener("pointerenter",function(e){if(e.pointerType==="mouse"){st.active=i;draw();}});
      el.addEventListener("click",function(){st.pinned=st.pinned===i?null:i;st.active=null;draw();});
    });
    wrap.onpointerleave=function(){if(st.active!==null){st.active=null;draw();}};
  }
  redrawFns.push(draw);
  if(typeof ResizeObserver!=="undefined"){
    var lw=0;new ResizeObserver(function(es){var w=Math.floor(es[0]&&es[0].contentRect.width||0);if(w>0&&Math.abs(w-lw)>2){lw=w;draw();}}).observe(wrap);
  }
  draw();
}

function mountShareChart(cfg){
  var root=document.getElementById(cfg.id);
  if(!root)return;
  var cats=cfg.cats;
  var initVis={};cats.forEach(function(c){initVis[c.key]=true;});
  var st={unit:"pct",active:null,pinned:null,vis:initVis};
  var kpiCls=cats.length>4?"ckpis-6":"ckpis";
  root.innerHTML='<div class="chead"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="ctitle">'+cfg.title+'</span><div class="tgrp"><button type="button" data-u="pct" class="tbtn on">割合 (100%)</button><button type="button" data-u="abs" class="tbtn">'+cfg.absLabel+'</button></div></div><div class="cleg"></div></div>'
    +'<div class="'+kpiCls+'">'+cats.map(function(c,ci){
      return '<div><div class="ckpi-lbl"><span>'+swatchHtml("bar",c.color,true)+' '+c.label+'</span>'+(ci===cats.length-1?'<span class="badge mono" data-k="badge">全期間計</span>':'')+'</div><div class="ckpi-val mono" data-k="v-'+c.key+'">—</div><div class="ckpi-sub mono" data-k="s-'+c.key+'">—</div></div>';
    }).join("")+'</div><div class="cwrap"></div>';

  var legEl=root.querySelector(".cleg"),wrap=root.querySelector(".cwrap");
  root.querySelectorAll("button[data-u]").forEach(function(b){
    b.onclick=function(){st.unit=b.getAttribute("data-u");draw();};
  });

  function rowsData(){return raw.map(pickRow);}
  function sumRow(list){
    var acc={};cats.forEach(function(c){acc[c.key]=0;});
    list.forEach(function(r){cats.forEach(function(c){acc[c.key]+=r[c.key]||0;});});
    return acc;
  }

  function draw(){
    var list=rowsData();
    root.querySelectorAll("button[data-u]").forEach(function(b){
      b.className="tbtn"+(b.getAttribute("data-u")===st.unit?" on":"");
    });
    legEl.innerHTML=cats.map(function(c){
      var on=st.vis[c.key];
      return '<button type="button" data-c="'+c.key+'" class="lbtn'+(on?"":" off")+'">'+swatchHtml("bar",c.color,on)+'<span>'+c.label+'</span></button>';
    }).join("");
    legEl.querySelectorAll("button[data-c]").forEach(function(b){
      b.onclick=function(){var k=b.getAttribute("data-c");st.vis[k]=!st.vis[k];draw();};
    });

    var idx=st.active!==null?st.active:st.pinned;
    var cur=idx!==null&&list[idx]?list[idx]:sumRow(list);
    var visTotal=cats.reduce(function(a,c){return a+(st.vis[c.key]?(cur[c.key]||0):0);},0);
    var badge=idx!==null&&list[idx]?list[idx].date.slice(5).replace("-","/"):"全期間計";
    root.querySelector('[data-k="badge"]').textContent=badge+" ("+cfg.fmtTotal(visTotal)+")";
    cats.forEach(function(c){
      var v=st.vis[c.key]?(cur[c.key]||0):0;
      var pct=visTotal>0?((v/visTotal)*100).toFixed(1)+"%":"0.0%";
      root.querySelector('[data-k="v-'+c.key+'"]').textContent=pct;
      root.querySelector('[data-k="s-'+c.key+'"]').textContent=cfg.fmtSub(v,visTotal);
    });

    var W=Math.max(300,Math.floor(wrap.clientWidth||540)),compact=W<460,H=232;
    var padL=compact?44:52,padR=16,padT=16,padB=28,plotW=Math.max(100,W-padL-padR),plotH=H-padT-padB;
    if(list.length===0){
      wrap.innerHTML='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'"><text x="'+(W/2)+'" y="'+(H/2)+'" text-anchor="middle" font-size="12" fill="var(--muted)">対象期間のデータがありません</text></svg>';
      return;
    }
    var dayTotals=list.map(function(r){return cats.reduce(function(a,c){return a+(st.vis[c.key]?(r[c.key]||0):0);},0);});
    var maxAbs=cfg.niceMax?cfg.niceMax(Math.max.apply(null,dayTotals)):niceCeil(Math.max.apply(null,dayTotals),cfg.isFloat);
    var n=list.length,stepX=plotW/n,barW=Math.max(6,Math.min(28,stepX*0.62));
    var svg='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" style="display:block;overflow:visible">';
    svg+='<text x="'+(padL-4)+'" y="'+(padT-4)+'" text-anchor="end" font-size="11" fill="var(--muted)">'+(st.unit==="pct"?"割合":cfg.absUnit)+'</text>';
    for(var s=0;s<=4;s++){
      var frac=s/4,y=(padT+plotH*(1-frac)).toFixed(1);
      var lbl=st.unit==="pct"?Math.round(frac*100)+"%":cfg.fmtAxis(maxAbs*frac);
      svg+='<line x1="'+padL+'" y1="'+y+'" x2="'+(W-padR)+'" y2="'+y+'" stroke="var(--border)" stroke-width="1"'+(s===0?"":' stroke-dasharray="3,3"')+'/>';
      svg+='<text x="'+(padL-6)+'" y="'+(+y+4)+'" text-anchor="end" font-size="11" fill="var(--muted)" class="mono">'+lbl+'</text>';
    }
    if(idx!==null&&list[idx]){
      svg+='<rect x="'+(padL+stepX*idx).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+plotH+'" fill="#0f172a" fill-opacity="0.05" rx="3"/>';
    }
    list.forEach(function(r,i){
      var dt=dayTotals[i],cx=padL+stepX*(i+0.5)-barW/2;
      if(dt<=0){
        svg+='<line x1="'+cx.toFixed(1)+'" y1="'+(padT+plotH)+'" x2="'+(cx+barW).toFixed(1)+'" y2="'+(padT+plotH)+'" stroke="var(--border)" stroke-width="2"/>';
        return;
      }
      var denom=st.unit==="pct"?dt:maxAbs,yCursor=padT+plotH;
      cats.forEach(function(c){
        if(!st.vis[c.key])return;
        var v=r[c.key]||0;
        if(v<=0)return;
        var segH=(v/denom)*plotH;
        yCursor-=segH;
        svg+='<rect x="'+cx.toFixed(1)+'" y="'+yCursor.toFixed(1)+'" width="'+barW.toFixed(1)+'" height="'+Math.max(1,segH).toFixed(1)+'" fill="'+c.color+'" fill-opacity="'+(idx===i?0.95:0.82)+'"/>';
      });
    });
    svg+=renderDateTicks(list.map(function(r){return r.date.slice(5).replace("-","/");}),function(i){return padL+stepX*(i+0.5);},stepX,padL,plotW,W,H,idx);
    list.forEach(function(_,i){
      svg+='<rect data-idx="'+i+'" x="'+(padL+stepX*i).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+(plotH+padB)+'" fill="transparent" style="cursor:pointer"/>';
    });
    svg+='</svg>';
    wrap.innerHTML=svg;
    wrap.querySelectorAll("rect[data-idx]").forEach(function(el){
      var i=Number(el.getAttribute("data-idx"));
      el.addEventListener("pointerenter",function(e){if(e.pointerType==="mouse"){st.active=i;draw();}});
      el.addEventListener("click",function(){st.pinned=st.pinned===i?null:i;st.active=null;draw();});
    });
    wrap.onpointerleave=function(){if(st.active!==null){st.active=null;draw();}};
  }
  redrawFns.push(draw);
  if(typeof ResizeObserver!=="undefined"){
    var lw=0;new ResizeObserver(function(es){var w=Math.floor(es[0]&&es[0].contentRect.width||0);if(w>0&&Math.abs(w-lw)>2){lw=w;draw();}}).observe(wrap);
  }
  draw();
}

function mountTokenActivityChart(id){
  var root=document.getElementById(id);
  if(!root)return;
  var st={mode:"daily",active:null,pinned:null,vis:{uncached:true,cached:true,lines:true,prs:true,commits:true}};
  var series=[
    {key:"uncached",label:"キャッシュなし",color:"var(--c-uncached)",shape:"bar"},
    {key:"cached",label:"キャッシュあり",color:"var(--c-cached)",shape:"bar"},
    {key:"lines",label:"変更行数",color:"var(--c-lines)",shape:"diamond"},
    {key:"prs",label:"PR数",color:"var(--c-prs)",shape:"circle"},
    {key:"commits",label:"コミット数",color:"var(--c-commits)",shape:"square"}
  ];
  root.innerHTML='<div class="chead"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="ctitle">日次アクティビティ × トークン消費</span><div class="tgrp"><button type="button" data-m="daily" class="tbtn on">日次</button><button type="button" data-m="cum" class="tbtn">累計</button></div></div><div class="cleg"></div></div>'
    +'<div class="ckpis-5">'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("bar","var(--c-uncached)",true)+' キャッシュなし</span></div><div class="ckpi-val mono" data-k="uncached">—</div><div class="ckpi-sub mono" data-k="uncached-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("bar","var(--c-cached)",true)+' キャッシュあり</span></div><div class="ckpi-val mono" data-k="cached">—</div><div class="ckpi-sub mono" data-k="cached-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("diamond","var(--c-lines)",true)+' コード変更行数</span></div><div class="ckpi-val mono" data-k="lines">—</div><div class="ckpi-sub mono" data-k="lines-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("circle","var(--c-prs)",true)+' PR作成数</span></div><div class="ckpi-val mono" data-k="prs">—</div><div class="ckpi-sub mono" data-k="prs-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("square","var(--c-commits)",true)+' コミット数</span><span class="badge mono" data-k="badge">全期間計</span></div><div class="ckpi-val mono" data-k="commits">—</div><div class="ckpi-sub mono" data-k="commits-sub">—</div></div>'
    +'</div><div class="cwrap"></div>';

  var legEl=root.querySelector(".cleg"),wrap=root.querySelector(".cwrap");
  root.querySelectorAll("button[data-m]").forEach(function(b){
    b.onclick=function(){st.mode=b.getAttribute("data-m");draw();};
  });

  function buildRows(){
    var c={prs:0,prsLeaf:0,prsProj:0,commits:0,add:0,del:0,lines:0,uncached:0,inp:0,out:0,cached:0,cread:0,ccreate:0};
    return raw.map(function(rawItem){
      var r=pickRow(rawItem);
      c.prs+=r.prs;c.prsLeaf+=r.prsLeaf;c.prsProj+=r.prsProj;
      c.commits+=r.commits;c.add+=r.add;c.del+=r.del;c.lines+=r.lines;
      c.uncached+=r.uncached;c.inp+=r.inp;c.out+=r.out;
      c.cached+=r.cached;c.cread+=r.cread;c.ccreate+=r.ccreate;
      var src=st.mode==="daily"?r:{...c};
      return {...src,date:rawItem.date.slice(5).replace("-","/"),fullDate:rawItem.date};
    });
  }
  function totalsRow(){
    var c={prs:0,prsLeaf:0,prsProj:0,commits:0,add:0,del:0,lines:0,uncached:0,inp:0,out:0,cached:0,cread:0,ccreate:0};
    raw.forEach(function(rawItem){
      var r=pickRow(rawItem);
      c.prs+=r.prs;c.prsLeaf+=r.prsLeaf;c.prsProj+=r.prsProj;
      c.commits+=r.commits;c.add+=r.add;c.del+=r.del;c.lines+=r.lines;
      c.uncached+=r.uncached;c.inp+=r.inp;c.out+=r.out;
      c.cached+=r.cached;c.cread+=r.cread;c.ccreate+=r.ccreate;
    });
    return c;
  }

  function draw(){
    root.querySelectorAll("button[data-m]").forEach(function(b){
      b.className="tbtn"+(b.getAttribute("data-m")===st.mode?" on":"");
    });
    legEl.innerHTML=series.map(function(s){
      var on=st.vis[s.key];
      return '<button type="button" data-s="'+s.key+'" class="lbtn'+(on?"":" off")+'">'+swatchHtml(s.shape,s.color,on)+'<span>'+s.label+'</span></button>';
    }).join("");
    legEl.querySelectorAll("button[data-s]").forEach(function(b){
      b.onclick=function(){var k=b.getAttribute("data-s");st.vis[k]=!st.vis[k];draw();};
    });

    var rows=buildRows(),idx=st.active!==null?st.active:st.pinned;
    var cur=idx!==null&&rows[idx]?rows[idx]:totalsRow();
    var badge=idx!==null&&rows[idx]?(st.mode==="cum"?"〜"+rows[idx].date+"累計":rows[idx].date):"全期間計";
    var dm=cur.inp+cur.cread+cur.ccreate,rt=dm>0?((cur.cread/dm)*100).toFixed(1)+"%":"0.0%";
    root.querySelector('[data-k="badge"]').textContent=badge;
    root.querySelector('[data-k="uncached"]').textContent=fmtInt(cur.uncached)+" tok";
    root.querySelector('[data-k="uncached-sub"]').textContent="In "+fmtShort(cur.inp)+" · Out "+fmtShort(cur.out);
    root.querySelector('[data-k="cached"]').textContent=fmtInt(cur.cached)+" tok";
    root.querySelector('[data-k="cached-sub"]').textContent="読取 "+fmtShort(cur.cread)+" · 生成 "+fmtShort(cur.ccreate)+" ("+rt+")";
    root.querySelector('[data-k="lines"]').textContent=fmtInt(cur.lines)+" 行";
    root.querySelector('[data-k="lines-sub"]').textContent="+"+fmtInt(cur.add)+" / -"+fmtInt(cur.del);
    root.querySelector('[data-k="prs"]').textContent=fmtInt(cur.prs)+" 件";
    root.querySelector('[data-k="prs-sub"]').textContent="実装 "+fmtInt(cur.prsLeaf)+" · 統合 "+fmtInt(cur.prsProj);
    root.querySelector('[data-k="commits"]').textContent=fmtInt(cur.commits)+" 件";
    root.querySelector('[data-k="commits-sub"]').textContent="重複排除SHA計";

    var W=Math.max(300,Math.floor(wrap.clientWidth||540)),compact=W<480,H=232;
    var showU=st.vis.uncached,showC=st.vis.cached;
    var padL=showU&&showC?(compact?76:90):(compact?46:54),padR=compact?68:92,padT=16,padB=28,plotW=Math.max(100,W-padL-padR),plotH=H-padT-padB;
    if(rows.length===0){
      wrap.innerHTML='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'"><text x="'+(W/2)+'" y="'+(H/2)+'" text-anchor="middle" font-size="12" fill="var(--muted)">対象期間のデータがありません</text></svg>';
      return;
    }
    var maxUncached=niceCeil(Math.max.apply(null,rows.map(function(r){return r.uncached;})),false);
    var maxCached=niceCeil(Math.max.apply(null,rows.map(function(r){return r.cached;})),false);
    var maxCount=niceCeil(Math.max.apply(null,rows.map(function(r){return Math.max(r.prs,r.commits);})),false);
    var maxLines=niceCeil(Math.max.apply(null,rows.map(function(r){return r.lines;})),false);
    var n=rows.length,stepX=plotW/n;
    var xAt=function(i){return padL+stepX*(i+0.5);};
    var yOf=function(v,m){return padT+plotH*(1-Math.min(v,m)/m);};

    var svg='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" style="display:block;overflow:visible">';
    var unitHdr=showU&&showC?'<tspan fill="var(--c-uncached)">なし</tspan><tspan fill="var(--muted)"> / </tspan><tspan fill="var(--c-cached)">あり</tspan>':showC?'<tspan fill="var(--c-cached)">キャッシュTok</tspan>':'<tspan fill="var(--c-uncached)">非キャッシュTok</tspan>';
    svg+='<text x="'+(padL-4)+'" y="'+(padT-4)+'" text-anchor="end" font-size="11">'+unitHdr+'</text>';
    svg+='<text x="'+(W-padR+6)+'" y="'+(padT-4)+'" text-anchor="start" font-size="11" fill="var(--muted)">'+(compact?"件 / 行":"件数 · 変更行数")+'</text>';
    for(var s=0;s<=4;s++){
      var frac=s/4,y=(padT+plotH*(1-frac)).toFixed(1);
      var uStr=fmtShort(maxUncached*frac),caStr=fmtShort(maxCached*frac);
      var lLbl=showU&&showC?'<tspan fill="var(--c-uncached)">'+uStr+'</tspan><tspan fill="var(--muted)"> / </tspan><tspan fill="var(--c-cached)">'+caStr+'</tspan>':showC?'<tspan fill="var(--c-cached)">'+caStr+'</tspan>':'<tspan fill="var(--c-uncached)">'+uStr+'</tspan>';
      var cVal=Math.round(maxCount*frac),lStr=fmtShort(maxLines*frac);
      var rStr=compact?(cVal+"/"+lStr):(cVal+"件 · "+lStr+"行");
      svg+='<line x1="'+padL+'" y1="'+y+'" x2="'+(W-padR)+'" y2="'+y+'" stroke="var(--border)" stroke-width="1"'+(s===0?"":' stroke-dasharray="3,3"')+'/>';
      svg+='<text x="'+(padL-6)+'" y="'+(+y+4)+'" text-anchor="end" font-size="11" class="mono">'+lLbl+'</text>';
      svg+='<text x="'+(W-padR+6)+'" y="'+(+y+4)+'" text-anchor="start" font-size="11" fill="var(--muted)" class="mono">'+rStr+'</text>';
    }
    if(idx!==null&&rows[idx]){
      svg+='<rect x="'+(padL+stepX*idx).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+plotH+'" fill="#0f172a" fill-opacity="0.05" rx="3"/>';
    }
    if(showU&&showC){
      var grpW=Math.max(7,Math.min(28,stepX*0.68)),gap=stepX>=14?2:1,bw=Math.max(2.5,(grpW-gap)/2);
      rows.forEach(function(r,i){
        var hi=idx===i;
        if(r.uncached>0){
          var ux=xAt(i)-gap/2-bw,uy=yOf(r.uncached,maxUncached),uh=Math.max(2,padT+plotH-uy);
          svg+='<rect x="'+ux.toFixed(1)+'" y="'+uy.toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+uh.toFixed(1)+'" rx="1.5" fill="var(--c-uncached)" fill-opacity="'+(hi?0.58:0.32)+'" stroke="var(--c-uncached)" stroke-width="'+(hi?1.5:1)+'"/>';
        }
        if(r.cached>0){
          var cx=xAt(i)+gap/2,cy=yOf(r.cached,maxCached),ch=Math.max(2,padT+plotH-cy);
          svg+='<rect x="'+cx.toFixed(1)+'" y="'+cy.toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+ch.toFixed(1)+'" rx="1.5" fill="var(--c-cached)" fill-opacity="'+(hi?0.58:0.32)+'" stroke="var(--c-cached)" stroke-width="'+(hi?1.5:1)+'"/>';
        }
      });
    }else if(showU||showC){
      var singleW=Math.max(6,Math.min(26,stepX*0.56)),col=showU?"var(--c-uncached)":"var(--c-cached)",mx=showU?maxUncached:maxCached;
      rows.forEach(function(r,i){
        var val=showU?r.uncached:r.cached;
        if(val<=0)return;
        var x=xAt(i)-singleW/2,yy=yOf(val,mx),hh=Math.max(2,padT+plotH-yy),hi=idx===i;
        svg+='<rect x="'+x.toFixed(1)+'" y="'+yy.toFixed(1)+'" width="'+singleW.toFixed(1)+'" height="'+hh.toFixed(1)+'" rx="2" fill="'+col+'" fill-opacity="'+(hi?0.52:0.28)+'" stroke="'+col+'" stroke-width="'+(hi?1.6:1.1)+'"/>';
      });
    }
    function poly(pts,col,w){
      var dStr=pts.map(function(p,i){return (i===0?"M":"L")+p[0].toFixed(1)+","+p[1].toFixed(1);}).join(" ");
      return '<path d="'+dStr+'" fill="none" stroke="'+col+'" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round"/>';
    }
    if(st.vis.prs){
      var p1=rows.map(function(r,i){return [xAt(i),yOf(r.prs,maxCount)];});
      svg+=poly(p1,"var(--c-prs)",2);
      p1.forEach(function(p,i){svg+='<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="'+(idx===i?4.6:3.1)+'" fill="var(--c-prs)" stroke="#fff" stroke-width="1.2"/>';});
    }
    if(st.vis.commits){
      var p2=rows.map(function(r,i){return [xAt(i),yOf(r.commits,maxCount)];});
      svg+=poly(p2,"var(--c-commits)",2);
      p2.forEach(function(p,i){var sz=idx===i?7.6:5.4;svg+='<rect x="'+(p[0]-sz/2).toFixed(1)+'" y="'+(p[1]-sz/2).toFixed(1)+'" width="'+sz+'" height="'+sz+'" rx="1" fill="var(--c-commits)" stroke="#fff" stroke-width="1.1"/>';});
    }
    if(st.vis.lines){
      var p3=rows.map(function(r,i){return [xAt(i),yOf(r.lines,maxLines)];});
      svg+=poly(p3,"var(--c-lines)",2.4);
      p3.forEach(function(p,i){var sz=idx===i?8:5.6;svg+='<rect x="'+(p[0]-sz/2).toFixed(1)+'" y="'+(p[1]-sz/2).toFixed(1)+'" width="'+sz+'" height="'+sz+'" transform="rotate(45 '+p[0].toFixed(1)+' '+p[1].toFixed(1)+')" fill="var(--c-lines)" stroke="#fff" stroke-width="1.1"/>';});
    }
    svg+=renderDateTicks(rows.map(function(r){return r.date;}),xAt,stepX,padL,plotW,W,H,idx);
    rows.forEach(function(_,i){
      svg+='<rect data-idx="'+i+'" x="'+(padL+stepX*i).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+(plotH+padB)+'" fill="transparent" style="cursor:pointer"/>';
    });
    svg+='</svg>';
    wrap.innerHTML=svg;
    wrap.querySelectorAll("rect[data-idx]").forEach(function(el){
      var i=Number(el.getAttribute("data-idx"));
      el.addEventListener("pointerenter",function(e){if(e.pointerType==="mouse"){st.active=i;draw();}});
      el.addEventListener("click",function(){st.pinned=st.pinned===i?null:i;st.active=null;draw();});
    });
    wrap.onpointerleave=function(){if(st.active!==null){st.active=null;draw();}};
  }
  redrawFns.push(draw);
  if(typeof ResizeObserver!=="undefined"){
    var lw=0;new ResizeObserver(function(es){var w=Math.floor(es[0]&&es[0].contentRect.width||0);if(w>0&&Math.abs(w-lw)>2){lw=w;draw();}}).observe(wrap);
  }
  draw();
}

function mountCacheHitChart(id){
  var root=document.getElementById(id);
  if(!root)return;
  var st={mode:"daily",active:null,pinned:null,vis:{rate:true,cread:true,ccreate:true}};
  var series=[
    {key:"rate",label:"ヒット率",color:"var(--c-hit)",shape:"bar"},
    {key:"cread",label:"キャッシュ読取",color:"var(--c-cached)",shape:"circle"},
    {key:"ccreate",label:"キャッシュ生成",color:"var(--c-cost)",shape:"square"}
  ];
  root.innerHTML='<div class="chead"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="ctitle">日次キャッシュヒット率</span><div class="tgrp"><button type="button" data-m="daily" class="tbtn on">日次</button><button type="button" data-m="cum" class="tbtn">累計</button></div></div><div class="cleg"></div></div>'
    +'<div class="ckpis">'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("bar","var(--c-hit)",true)+' キャッシュヒット率</span></div><div class="ckpi-val mono" data-k="rate">—</div><div class="ckpi-sub mono" data-k="rate-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("circle","var(--c-cached)",true)+' キャッシュ読取</span></div><div class="ckpi-val mono" data-k="cread">—</div><div class="ckpi-sub mono">cache_read</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("square","var(--c-cost)",true)+' キャッシュ生成</span></div><div class="ckpi-val mono" data-k="ccreate">—</div><div class="ckpi-sub mono">cache_creation</div></div>'
    +'<div><div class="ckpi-lbl"><span>非キャッシュ入力</span><span class="badge mono" data-k="badge">全期間計</span></div><div class="ckpi-val mono" data-k="inp">—</div><div class="ckpi-sub mono">input_tokens</div></div>'
    +'</div><div class="cwrap"></div>';

  var legEl=root.querySelector(".cleg"),wrap=root.querySelector(".cwrap");
  root.querySelectorAll("button[data-m]").forEach(function(b){
    b.onclick=function(){st.mode=b.getAttribute("data-m");draw();};
  });

  function buildRows(){
    var c={inp:0,cread:0,ccreate:0};
    return raw.map(function(rawItem){
      var r=pickRow(rawItem);
      c.inp+=r.inp;c.cread+=r.cread;c.ccreate+=r.ccreate;
      var src=st.mode==="daily"?r:{inp:c.inp,cread:c.cread,ccreate:c.ccreate};
      var dm=src.inp+src.cread+src.ccreate;
      return {date:rawItem.date.slice(5).replace("-","/"),inp:src.inp,cread:src.cread,ccreate:src.ccreate,denom:dm,rate:dm>0?(src.cread/dm)*100:0};
    });
  }
  function totalsRow(){
    var c={inp:0,cread:0,ccreate:0};
    raw.forEach(function(rawItem){var r=pickRow(rawItem);c.inp+=r.inp;c.cread+=r.cread;c.ccreate+=r.ccreate;});
    c.denom=c.inp+c.cread+c.ccreate;
    c.rate=c.denom>0?(c.cread/c.denom)*100:0;
    return c;
  }

  function draw(){
    root.querySelectorAll("button[data-m]").forEach(function(b){
      b.className="tbtn"+(b.getAttribute("data-m")===st.mode?" on":"");
    });
    legEl.innerHTML=series.map(function(s){
      var on=st.vis[s.key];
      return '<button type="button" data-s="'+s.key+'" class="lbtn'+(on?"":" off")+'">'+swatchHtml(s.shape,s.color,on)+'<span>'+s.label+'</span></button>';
    }).join("");
    legEl.querySelectorAll("button[data-s]").forEach(function(b){
      b.onclick=function(){var k=b.getAttribute("data-s");st.vis[k]=!st.vis[k];draw();};
    });

    var rows=buildRows(),idx=st.active!==null?st.active:st.pinned;
    var cur=idx!==null&&rows[idx]?rows[idx]:totalsRow();
    var badge=idx!==null&&rows[idx]?(st.mode==="cum"?"〜"+rows[idx].date+"累計":rows[idx].date):"全期間計";
    root.querySelector('[data-k="badge"]').textContent=badge;
    root.querySelector('[data-k="rate"]').textContent=cur.rate.toFixed(1)+"%";
    root.querySelector('[data-k="rate-sub"]').textContent="総入力 "+fmtShort(cur.denom)+" tok";
    root.querySelector('[data-k="cread"]').textContent=fmtInt(cur.cread)+" tok";
    root.querySelector('[data-k="ccreate"]').textContent=fmtInt(cur.ccreate)+" tok";
    root.querySelector('[data-k="inp"]').textContent=fmtInt(cur.inp)+" tok";

    var W=Math.max(300,Math.floor(wrap.clientWidth||540)),compact=W<460,H=232;
    var padL=compact?46:54,padR=compact?54:68,padT=16,padB=28,plotW=Math.max(100,W-padL-padR),plotH=H-padT-padB;
    if(rows.length===0){
      wrap.innerHTML='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'"><text x="'+(W/2)+'" y="'+(H/2)+'" text-anchor="middle" font-size="12" fill="var(--muted)">対象期間のデータがありません</text></svg>';
      return;
    }
    var maxTok=niceCeil(Math.max.apply(null,rows.map(function(r){return Math.max(r.cread,r.ccreate);})),false);
    var n=rows.length,stepX=plotW/n;
    var xAt=function(i){return padL+stepX*(i+0.5);};
    var yOf=function(v,m){return padT+plotH*(1-Math.min(v,m)/m);};

    var svg='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" style="display:block;overflow:visible">';
    svg+='<text x="'+(padL-4)+'" y="'+(padT-4)+'" text-anchor="end" font-size="11" fill="var(--c-hit)">ヒット率</text>';
    svg+='<text x="'+(W-padR+6)+'" y="'+(padT-4)+'" text-anchor="start" font-size="11" fill="var(--muted)">Tok</text>';
    for(var s=0;s<=4;s++){
      var frac=s/4,y=(padT+plotH*(1-frac)).toFixed(1);
      var lStr=Math.round(frac*100)+"%",rStr=fmtShort(maxTok*frac);
      svg+='<line x1="'+padL+'" y1="'+y+'" x2="'+(W-padR)+'" y2="'+y+'" stroke="var(--border)" stroke-width="1"'+(s===0?"":' stroke-dasharray="3,3"')+'/>';
      svg+='<text x="'+(padL-6)+'" y="'+(+y+4)+'" text-anchor="end" font-size="11" fill="var(--muted)" class="mono">'+lStr+'</text>';
      svg+='<text x="'+(W-padR+6)+'" y="'+(+y+4)+'" text-anchor="start" font-size="11" fill="var(--muted)" class="mono">'+rStr+'</text>';
    }
    if(idx!==null&&rows[idx]){
      svg+='<rect x="'+(padL+stepX*idx).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+plotH+'" fill="#0f172a" fill-opacity="0.05" rx="3"/>';
    }
    if(st.vis.rate){
      var barW=Math.max(6,Math.min(26,stepX*0.56));
      rows.forEach(function(r,i){
        if(r.rate<=0)return;
        var x=xAt(i)-barW/2,yy=yOf(r.rate,100),hh=Math.max(2,padT+plotH-yy),hi=idx===i;
        svg+='<rect x="'+x.toFixed(1)+'" y="'+yy.toFixed(1)+'" width="'+barW.toFixed(1)+'" height="'+hh.toFixed(1)+'" rx="2" fill="var(--c-hit)" fill-opacity="'+(hi?0.52:0.28)+'" stroke="var(--c-hit)" stroke-width="'+(hi?1.6:1.1)+'"/>';
      });
    }
    function poly(pts,col,w){
      var dStr=pts.map(function(p,i){return (i===0?"M":"L")+p[0].toFixed(1)+","+p[1].toFixed(1);}).join(" ");
      return '<path d="'+dStr+'" fill="none" stroke="'+col+'" stroke-width="'+w+'" stroke-linecap="round" stroke-linejoin="round"/>';
    }
    if(st.vis.cread){
      var p1=rows.map(function(r,i){return [xAt(i),yOf(r.cread,maxTok)];});
      svg+=poly(p1,"var(--c-cached)",2);
      p1.forEach(function(p,i){svg+='<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="'+(idx===i?4.6:3.1)+'" fill="var(--c-cached)" stroke="#fff" stroke-width="1.2"/>';});
    }
    if(st.vis.ccreate){
      var p2=rows.map(function(r,i){return [xAt(i),yOf(r.ccreate,maxTok)];});
      svg+=poly(p2,"var(--c-cost)",2);
      p2.forEach(function(p,i){var sz=idx===i?7.6:5.4;svg+='<rect x="'+(p[0]-sz/2).toFixed(1)+'" y="'+(p[1]-sz/2).toFixed(1)+'" width="'+sz+'" height="'+sz+'" rx="1" fill="var(--c-cost)" stroke="#fff" stroke-width="1.1"/>';});
    }
    svg+=renderDateTicks(rows.map(function(r){return r.date;}),xAt,stepX,padL,plotW,W,H,idx);
    rows.forEach(function(_,i){
      svg+='<rect data-idx="'+i+'" x="'+(padL+stepX*i).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+(plotH+padB)+'" fill="transparent" style="cursor:pointer"/>';
    });
    svg+='</svg>';
    wrap.innerHTML=svg;
    wrap.querySelectorAll("rect[data-idx]").forEach(function(el){
      var i=Number(el.getAttribute("data-idx"));
      el.addEventListener("pointerenter",function(e){if(e.pointerType==="mouse"){st.active=i;draw();}});
      el.addEventListener("click",function(){st.pinned=st.pinned===i?null:i;st.active=null;draw();});
    });
    wrap.onpointerleave=function(){if(st.active!==null){st.active=null;draw();}};
  }
  redrawFns.push(draw);
  if(typeof ResizeObserver!=="undefined"){
    var lw=0;new ResizeObserver(function(es){var w=Math.floor(es[0]&&es[0].contentRect.width||0);if(w>0&&Math.abs(w-lw)>2){lw=w;draw();}}).observe(wrap);
  }
  draw();
}

mountActivityChart({
  id:"chart-act-cost",
  title:"日次アクティビティ × AI コスト",
  metricLabel:"AIコスト",
  metricColor:"var(--c-cost)",
  unitLabel:"料金($)",
  isFloat:true,
  getVal:function(r){return r.cost;},
  fmtAxis:function(v){return Number.isInteger(v)?"$"+v:"$"+v.toFixed(v<1?2:1);},
  fmtKpi:function(v){return "$"+v.toFixed(2);},
  fmtSub:function(r){return fmtInt(r.runs)+" 実行";}
});
mountTokenActivityChart("chart-act-tokens");
mountCacheHitChart("chart-cache-hit");
mountShareChart({
  id:"chart-pr-share",
  title:"日次 PR 開発内訳割合（100% 積み上げ）",
  absLabel:"件数",
  absUnit:"件",
  isFloat:false,
  cats:[
    {key:"prAiOnlyCount",label:"AIのみで完了",color:"var(--c-ai-only)"},
    {key:"prAiDevHumanReviewCount",label:"AI開発・人間レビュー",color:"var(--c-ai-rev)"},
    {key:"prAiAndHumanDevCount",label:"AIと人間が開発",color:"var(--c-both)"},
    {key:"prHumanOnlyCount",label:"人間が開発",color:"var(--c-human)"}
  ],
  fmtAxis:function(v){return String(Math.round(v));},
  fmtTotal:function(v){return fmtInt(v)+"件";},
  fmtSub:function(v,tot){return fmtInt(v)+" / "+fmtInt(tot)+" 件";}
});
mountShareChart({
  id:"stages",
  title:"工程別内訳 — 日次コスト割合（100% 積み上げ）",
  absLabel:"金額 ($)",
  absUnit:"$",
  isFloat:true,
  cats:[
    {key:"stDec",label:"Decompose",color:"var(--c-st-dec)"},
    {key:"stSpec",label:"Spec",color:"var(--c-st-spec)"},
    {key:"stImpl",label:"Implement",color:"var(--c-st-impl)"},
    {key:"stRev",label:"Review",color:"var(--c-st-rev)"},
    {key:"stRevis",label:"Revise",color:"var(--c-st-revis)"},
    {key:"stOth",label:"Other",color:"var(--c-st-oth)"}
  ],
  fmtAxis:function(v){return Number.isInteger(v)?"$"+v:"$"+v.toFixed(v<1?2:1);},
  fmtTotal:function(v){return "$"+v.toFixed(2);},
  fmtSub:function(v){return "$"+v.toFixed(2);}
});
mountShareChart({
  id:"chart-stage-leadtime",
  title:"工程別リードタイム — 日次時間割合（100% 積み上げ）",
  absLabel:"時間",
  absUnit:"リードタイム",
  isFloat:false,
  niceMax:niceTimeCeil,
  cats:[
    {key:"ltDec",label:"Decompose",color:"var(--c-st-dec)"},
    {key:"ltSpec",label:"Spec",color:"var(--c-st-spec)"},
    {key:"ltImpl",label:"Implement",color:"var(--c-st-impl)"},
    {key:"ltRev",label:"Review",color:"var(--c-st-rev)"},
    {key:"ltRevis",label:"Revise",color:"var(--c-st-revis)"},
    {key:"ltOth",label:"Other",color:"var(--c-st-oth)"}
  ],
  fmtAxis:fmtDurAxis,
  fmtTotal:fmtDur,
  fmtSub:function(v){return fmtDur(v);}
});
})();`;

const die = (msg) => {
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(1);
};
const isDateStr = (s) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const runDate = (s) => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
};
const isoDay = (s) =>
  s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? runDate(`${s}T00:00:00Z`) : null;
const expandDateSpan = (start, end) => {
  const sMs = Date.parse(`${start}T00:00:00Z`);
  const eMs = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(sMs) || Number.isNaN(eMs) || eMs < sMs) return [];
  const days = Math.round((eMs - sMs) / 86_400_000);
  if (days > 400) return [];
  const out = [];
  for (let i = 0; i <= days; i++) {
    out.push(new Date(sMs + i * 86_400_000).toISOString().slice(0, 10));
  }
  return out;
};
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
const adminKey = (process.env.OPT_ADMIN_KEY || "").trim();
const enablePrediction = process.env.OPT_NO_PREDICT !== "1";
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

function loadRepoConfig() {
  const defaults = {
    aiLabel: "AI",
    branchPatterns: {
      projectBase: "feature/base-issue-{{ISSUE_NUMBER}}",
      issue: "feature/issue-{{ISSUE_NUMBER}}",
      childIssue: "feature/issue-{{ISSUE_NUMBER}}",
    },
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
      aiLabel:
        typeof cfg?.aiLabel === "string" && cfg.aiLabel.trim()
          ? cfg.aiLabel.trim()
          : defaults.aiLabel,
      branchPatterns: {
        projectBase: isValidPattern(b.projectBase)
          ? b.projectBase.trim()
          : defaults.branchPatterns.projectBase,
        issue: isValidPattern(b.issue)
          ? b.issue.trim()
          : defaults.branchPatterns.issue,
        childIssue: isValidPattern(b.childIssue)
          ? b.childIssue.trim()
          : defaults.branchPatterns.childIssue,
      },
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

const isAiActor = (actor) => {
  if (!actor) return false;
  const t = String(actor.__typename || actor.type || "").toLowerCase();
  const login = String(actor.login || "").toLowerCase();
  return (
    t === "bot" ||
    login.endsWith("[bot]") ||
    login === "toheros" ||
    login.startsWith("claude")
  );
};

const isAiCommitAuthor = (ca) => {
  if (!ca) return false;
  if (isAiActor(ca.user)) return true;
  const name = String(ca.name || "").toLowerCase();
  const email = String(ca.email || "").toLowerCase();
  return (
    name.endsWith("[bot]") ||
    name === "toheros" ||
    name.includes("claude") ||
    email.includes("[bot]@") ||
    email.endsWith("@anthropic.com")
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

const scaleBaseline = (b, factor) => ({
  cost: b.cost * factor,
  turns: Math.max(1, Math.round(b.turns * factor)),
  input: Math.max(1, Math.round(b.input * factor)),
  output: Math.max(1, Math.round(b.output * factor)),
  cacheRead: Math.max(0, Math.round(b.cacheRead * factor)),
  cacheCreate: Math.max(0, Math.round(b.cacheCreate * factor)),
});

function deriveBaselines(runs) {
  const buckets = {
    implementAgent: [],
    reviseAgent: [],
    Spec: [],
    Decompose: [],
    Review: [],
  };
  for (const run of runs) {
    if (isExcludedWorkflow(run.workflowName)) continue;
    for (const rec of run.records) {
      if (!(rec.totalCostUsd > 0)) continue;
      const sample = {
        cost: rec.totalCostUsd,
        turns: rec.numTurns ?? 1,
        input: rec.inputTokens ?? 0,
        output: rec.outputTokens ?? 0,
        cacheRead: rec.cacheReadInputTokens ?? 0,
        cacheCreate: rec.cacheCreationInputTokens ?? 0,
      };
      const p = String(rec.prompt || "").toLowerCase();
      if (p.includes("implementer")) buckets.implementAgent.push(sample);
      else if (p.includes("pr-reviser") || p.includes("conflict-resolver"))
        buckets.reviseAgent.push(sample);
      else if (p.includes("spec-writer")) buckets.Spec.push(sample);
      else if (p.includes("project-decomposer")) buckets.Decompose.push(sample);
      else if (p.includes("review-judge")) buckets.Review.push(sample);
    }
  }
  const meanOf = (samples, fallback) => {
    if (samples.length === 0) return fallback;
    const n = samples.length;
    const sum = samples.reduce(
      (a, s) => ({
        cost: a.cost + s.cost,
        turns: a.turns + s.turns,
        input: a.input + s.input,
        output: a.output + s.output,
        cacheRead: a.cacheRead + s.cacheRead,
        cacheCreate: a.cacheCreate + s.cacheCreate,
      }),
      { cost: 0, turns: 0, input: 0, output: 0, cacheRead: 0, cacheCreate: 0 },
    );
    return {
      cost: sum.cost / n,
      turns: Math.max(1, Math.round(sum.turns / n)),
      input: Math.round(sum.input / n),
      output: Math.round(sum.output / n),
      cacheRead: Math.round(sum.cacheRead / n),
      cacheCreate: Math.round(sum.cacheCreate / n),
    };
  };
  const implBase = meanOf(
    buckets.implementAgent,
    DEFAULT_BASELINES.implementAgent,
  );
  const revFallback =
    buckets.implementAgent.length > 0
      ? scaleBaseline(implBase, 0.75)
      : DEFAULT_BASELINES.reviseAgent;
  return {
    implementAgent: implBase,
    reviseAgent: meanOf(buckets.reviseAgent, revFallback),
    Spec: meanOf(buckets.Spec, DEFAULT_BASELINES.Spec),
    Decompose: meanOf(buckets.Decompose, DEFAULT_BASELINES.Decompose),
    Review: meanOf(buckets.Review, DEFAULT_BASELINES.Review),
  };
}

function aggregate({
  runs,
  relations,
  branchPatterns,
  filter,
  pullRequests,
  issueStates,
  anthropicDaily,
  enablePrediction: predEnabled,
}) {
  const parentOf = new Map();
  for (const r of relations)
    if (r.parentIssueNumber !== null)
      parentOf.set(r.issueNumber, r.parentIssueNumber);
  const projectSet = new Set(parentOf.values());
  for (const s of issueStates ?? []) {
    if (s.isProject) projectSet.add(s.issueNumber);
  }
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
  const newGitAcc = () => ({
    commits: new Set(),
    fallbackCommitCount: 0,
    leafAdditions: 0,
    leafDeletions: 0,
    leafPrCount: 0,
    projAdditions: 0,
    projDeletions: 0,
  });
  const newDayAct = () => ({
    cost: 0,
    runs: new Set(),
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheCreate: 0,
    stages: emptyStages(),
    stageLeadSec: emptyStages(),
    measuredCost: 0,
    measuredRuns: new Set(),
    measuredInput: 0,
    measuredOutput: 0,
    measuredCacheRead: 0,
    measuredCacheCreate: 0,
    measuredStages: emptyStages(),
    measuredStageLeadSec: emptyStages(),
    prs: 0,
    prsLeaf: 0,
    prsProj: 0,
    commits: 0,
    additions: 0,
    deletions: 0,
    prAiOnly: 0,
    prAiDevHumanReview: 0,
    prAiAndHumanDev: 0,
    prHumanOnly: 0,
  });
  const toTotals = (a) => {
    const denom = a.input + a.cacheRead + a.cacheCreate;
    return {
      totalCostUsd: Math.max(0, a.cost),
      runCount: a.runs.size,
      numTurns: Math.max(0, Math.round(a.turns)),
      inputTokens: Math.max(0, Math.round(a.input)),
      outputTokens: Math.max(0, Math.round(a.output)),
      cacheReadInputTokens: Math.max(0, Math.round(a.cacheRead)),
      cacheCreationInputTokens: Math.max(0, Math.round(a.cacheCreate)),
      cacheReadRate:
        denom > 0 ? Math.min(1, Math.max(0, a.cacheRead / denom)) : 0,
    };
  };
  const toStageCosts = (m) =>
    STAGES.map((s) => ({ stage: s, totalCostUsd: Math.max(0, m[s]) }));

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

  const allItems = [];
  for (const run of runs) {
    if (isExcludedWorkflow(run.workflowName)) continue;
    const date = runDate(run.createdAt);
    if (date === null) continue;
    for (const rec of run.records) {
      const r = resolveTarget(rec, run.headBranch);
      if (!r) continue;
      allItems.push({
        runId: run.runId,
        createdAt: run.createdAt,
        date,
        resolved: r,
        stage: resolveStage(rec, run.workflowName),
        cost: rec.totalCostUsd ?? 0,
        turns: rec.numTurns ?? 0,
        input: rec.inputTokens ?? 0,
        output: rec.outputTokens ?? 0,
        cacheRead: rec.cacheReadInputTokens ?? 0,
        cacheCreate: rec.cacheCreationInputTokens ?? 0,
        predicted: false,
      });
    }
  }

  let predictedRecordCount = 0;
  if (predEnabled) {
    const baselines = deriveBaselines(runs);
    const leafPrLinesByIssue = new Map();
    const leafLineSamples = [];
    for (const pr of pullRequests ?? []) {
      const isProj =
        patternToRegex(branchPatterns.projectBase, "\\d+").test(
          pr.headBranch,
        ) || /^feature\/tag-/.test(pr.headBranch);
      if (isProj) continue;
      const lines = (pr.additions ?? 0) + (pr.deletions ?? 0);
      if (lines > 0) leafLineSamples.push(lines);
      const t = resolveTarget(
        { issueNumber: pr.linkedIssueNumber },
        pr.headBranch,
      );
      if (t && !t.isProjectLevel) {
        leafPrLinesByIssue.set(
          t.issue,
          Math.max(leafPrLinesByIssue.get(t.issue) ?? 0, lines),
        );
      }
    }
    leafLineSamples.sort((a, b) => a - b);
    const medianLines =
      leafLineSamples.length > 0
        ? (leafLineSamples[Math.floor(leafLineSamples.length / 2)] ?? 250)
        : 250;
    const lineFactor = (lines) => {
      if (!lines || lines <= 0 || medianLines <= 0) return 1;
      return Math.min(2.2, Math.max(0.55, Math.sqrt(lines / medianLines)));
    };

    const imputed = [];
    const coveredIssues = new Set();
    const decomposedProjects = new Set();
    for (const item of allItems) {
      coveredIssues.add(item.resolved.issue);
      if (item.stage === "Decompose" && item.resolved.project !== null) {
        decomposedProjects.add(item.resolved.project);
      }
    }

    for (const run of runs) {
      if (isExcludedWorkflow(run.workflowName)) continue;
      const date = runDate(run.createdAt);
      if (!date) continue;
      const prompts = run.records.map((r) =>
        String(r.prompt || "").toLowerCase(),
      );
      const hasAccept = prompts.some((p) => p.includes("acceptance-checker"));
      const hasImplAgent = prompts.some((p) => p.includes("implementer"));
      const hasRevSum = prompts.some((p) => p.includes("revision-summarizer"));
      const hasRevAgent = prompts.some(
        (p) => p.includes("pr-reviser") || p.includes("conflict-resolver"),
      );
      const anchorRec = run.records[0];
      if (!anchorRec) continue;
      const resolved = resolveTarget(anchorRec, run.headBranch);
      if (!resolved) continue;
      const factor = lineFactor(leafPrLinesByIssue.get(resolved.issue));
      if (hasAccept && !hasImplAgent) {
        imputed.push({
          runId: run.runId,
          createdAt: run.createdAt,
          date,
          resolved,
          stage: "Implement",
          ...scaleBaseline(baselines.implementAgent, factor),
          predicted: true,
        });
      }
      if (hasRevSum && !hasRevAgent) {
        imputed.push({
          runId: run.runId,
          createdAt: run.createdAt,
          date,
          resolved,
          stage: "Revise",
          ...scaleBaseline(baselines.reviseAgent, factor),
          predicted: true,
        });
      }
    }

    let synthRunId = -1;
    const sortedPrs = [...(pullRequests ?? [])].sort((a, b) =>
      a.createdAt < b.createdAt ? -1 : 1,
    );
    for (const pr of sortedPrs) {
      const hasAi =
        Boolean(pr.hasAiCommit) ||
        ((pr.commits?.length ?? 0) === 0 && Boolean(pr.isAiAuthor));
      if (!hasAi) continue;
      const date = runDate(pr.createdAt);
      if (!date) continue;
      const resolved = resolveTarget(
        { issueNumber: pr.linkedIssueNumber },
        pr.headBranch,
      );
      if (!resolved) continue;

      if (
        resolved.project !== null &&
        !decomposedProjects.has(resolved.project)
      ) {
        decomposedProjects.add(resolved.project);
        imputed.push({
          runId: synthRunId--,
          createdAt: pr.createdAt,
          date,
          resolved: {
            issue: resolved.project,
            project: resolved.project,
            isProjectLevel: true,
          },
          stage: "Decompose",
          ...baselines.Decompose,
          predicted: true,
        });
      }
      if (resolved.isProjectLevel) {
        if (!coveredIssues.has(resolved.issue)) {
          imputed.push({
            runId: synthRunId--,
            createdAt: pr.createdAt,
            date,
            resolved,
            stage: "Review",
            ...baselines.Review,
            predicted: true,
          });
        }
        continue;
      }
      if (coveredIssues.has(resolved.issue)) continue;
      coveredIssues.add(resolved.issue);

      const lines = (pr.additions ?? 0) + (pr.deletions ?? 0);
      const factor = lineFactor(lines);
      imputed.push(
        {
          runId: synthRunId--,
          createdAt: pr.createdAt,
          date,
          resolved,
          stage: "Spec",
          ...baselines.Spec,
          predicted: true,
        },
        {
          runId: synthRunId--,
          createdAt: pr.createdAt,
          date,
          resolved,
          stage: "Implement",
          ...scaleBaseline(baselines.implementAgent, factor),
          predicted: true,
        },
        {
          runId: synthRunId--,
          createdAt: pr.createdAt,
          date,
          resolved,
          stage: "Review",
          ...baselines.Review,
          predicted: true,
        },
      );
      const aiCommits = (pr.commits ?? []).filter((c) => c.isAiAuthor).length;
      const revCycles = Math.min(3, Math.max(0, aiCommits - 1));
      for (let k = 0; k < revCycles; k++) {
        imputed.push({
          runId: synthRunId--,
          createdAt: pr.createdAt,
          date,
          resolved,
          stage: "Revise",
          ...scaleBaseline(baselines.reviseAgent, factor),
          predicted: true,
        });
      }
    }
    predictedRecordCount = imputed.length;
    allItems.push(...imputed);
  }

  const total = newAcc();
  const measuredTotal = newAcc();
  const stages = emptyStages();
  const dailyMap = new Map();
  const actMap = new Map();
  const getAct = (d) => {
    const cur = actMap.get(d) ?? newDayAct();
    actMap.set(d, cur);
    return cur;
  };
  const projects = new Map();
  const issues = new Map();
  const addItemToAcc = (a, item) => {
    a.cost += item.cost;
    a.runs.add(item.runId);
    a.turns += item.turns;
    a.input += item.input;
    a.output += item.output;
    a.cacheRead += item.cacheRead;
    a.cacheCreate += item.cacheCreate;
  };

  for (const item of allItems) {
    if (!isLifecycle) {
      if (fFrom && item.date < fFrom) continue;
      if (fTo && item.date > fTo) continue;
    }
    const r = item.resolved;
    if (fProject !== undefined && r.project !== fProject) continue;
    if (fIssue !== undefined && r.issue !== fIssue) continue;

    addItemToAcc(total, item);
    if (!item.predicted) addItemToAcc(measuredTotal, item);
    stages[item.stage] += item.cost;
    if (r.project !== null) {
      const p = projects.get(r.project) ?? {
        acc: newAcc(),
        stages: emptyStages(),
      };
      projects.set(r.project, p);
      addItemToAcc(p.acc, item);
      p.stages[item.stage] += item.cost;
    }
    if (!r.isProjectLevel) {
      const i = issues.get(r.issue) ?? { acc: newAcc(), project: r.project };
      issues.set(r.issue, i);
      addItemToAcc(i.acc, item);
    }
    const d = dailyMap.get(item.date) ?? { cost: 0, runs: new Set() };
    d.cost += item.cost;
    d.runs.add(item.runId);
    dailyMap.set(item.date, d);

    const da = getAct(item.date);
    da.cost += item.cost;
    da.runs.add(item.runId);
    da.input += item.input;
    da.output += item.output;
    da.cacheRead += item.cacheRead;
    da.cacheCreate += item.cacheCreate;
    da.stages[item.stage] += item.cost;
    if (!item.predicted) {
      da.measuredCost += item.cost;
      da.measuredRuns.add(item.runId);
      da.measuredInput += item.input;
      da.measuredOutput += item.output;
      da.measuredCacheRead += item.cacheRead;
      da.measuredCacheCreate += item.cacheCreate;
      da.measuredStages[item.stage] += item.cost;
    }
  }

  let usedAnthropicApi = false;
  if (predEnabled && !isLifecycle && (anthropicDaily?.length ?? 0) > 0) {
    for (const apiDay of anthropicDaily) {
      const d = isoDay(apiDay.date);
      if (!d) continue;
      if (fFrom && d < fFrom) continue;
      if (fTo && d > fTo) continue;
      usedAnthropicApi = true;
      const da = getAct(d);
      const apiCost = apiDay.totalCostUsd ?? 0;
      const apiIn = apiDay.uncachedInputTokens ?? 0;
      const apiOut = apiDay.outputTokens ?? 0;
      const apiCr = apiDay.cacheReadInputTokens ?? 0;
      const apiCc = apiDay.cacheCreationInputTokens ?? 0;

      const prevCost = da.cost;
      total.cost += apiCost - prevCost;
      total.input += apiIn - da.input;
      total.output += apiOut - da.output;
      total.cacheRead += apiCr - da.cacheRead;
      total.cacheCreate += apiCc - da.cacheCreate;

      if (prevCost > 0) {
        const ratio = apiCost / prevCost;
        for (const s of STAGES) {
          const nextS = da.stages[s] * ratio;
          stages[s] += nextS - da.stages[s];
          da.stages[s] = nextS;
        }
      } else if (apiCost > 0) {
        da.stages.Other += apiCost;
        stages.Other += apiCost;
      }
      da.cost = apiCost;
      da.input = apiIn;
      da.output = apiOut;
      da.cacheRead = apiCr;
      da.cacheCreate = apiCc;
      const dm = dailyMap.get(d) ?? { cost: 0, runs: new Set() };
      dm.cost = apiCost;
      dailyMap.set(d, dm);
    }
  }

  const seenCommits = new Set();
  const completedProjects = new Set();
  const completedIssues = new Set();
  const projectGit = new Map();
  const issueGit = new Map();
  const getProjectGit = (n) => {
    const cur = projectGit.get(n) ?? newGitAcc();
    projectGit.set(n, cur);
    return cur;
  };
  const getIssueGit = (n) => {
    const cur = issueGit.get(n) ?? newGitAcc();
    issueGit.set(n, cur);
    return cur;
  };

  for (const st of issueStates ?? []) {
    if (!st.isClosed) continue;
    const num = st.issueNumber;
    const isProj = Boolean(st.isProject) || projectSet.has(num);
    if (isLifecycle) {
      const proj = isProj ? num : (parentOf.get(num) ?? null);
      if (fProject !== undefined && proj !== fProject) continue;
      if (fIssue !== undefined && num !== fIssue) continue;
    } else {
      const cd = st.closedAt ? runDate(st.closedAt) : null;
      if (!cd) continue;
      if (fFrom && cd < fFrom) continue;
      if (fTo && cd > fTo) continue;
    }
    if (isProj) completedProjects.add(num);
    else completedIssues.add(num);
  }

  for (const pr of pullRequests ?? []) {
    const prDate = runDate(pr.createdAt);
    if (prDate === null) continue;
    const prTarget = resolveTarget(
      { issueNumber: pr.linkedIssueNumber },
      pr.headBranch,
    );
    if (isLifecycle) {
      if (!prTarget) continue;
      if (fProject !== undefined && prTarget.project !== fProject) continue;
      if (fIssue !== undefined && prTarget.issue !== fIssue) continue;
    }
    if (prTarget && pr.mergedAt) {
      const md = runDate(pr.mergedAt);
      const mInRange =
        isLifecycle ||
        (md !== null && (!fFrom || md >= fFrom) && (!fTo || md <= fTo));
      if (mInRange) {
        if (prTarget.isProjectLevel) completedProjects.add(prTarget.issue);
        else completedIssues.add(prTarget.issue);
      }
    }
    const isProj =
      patternToRegex(branchPatterns.projectBase, "\\d+").test(pr.headBranch) ||
      /^feature\/tag-/.test(pr.headBranch);
    const prInRange =
      isLifecycle || ((!fFrom || prDate >= fFrom) && (!fTo || prDate <= fTo));
    if (prInRange) {
      const da = getAct(prDate);
      const prAdd = pr.additions ?? 0;
      const prDel = pr.deletions ?? 0;
      da.prs += 1;
      if (isProj) {
        da.prsProj += 1;
      } else {
        da.prsLeaf += 1;
        da.additions += prAdd;
        da.deletions += prDel;
      }
      if (prTarget) {
        if (!prTarget.isProjectLevel) {
          const ig = getIssueGit(prTarget.issue);
          if (isProj) {
            ig.projAdditions += prAdd;
            ig.projDeletions += prDel;
          } else {
            ig.leafAdditions += prAdd;
            ig.leafDeletions += prDel;
            ig.leafPrCount += 1;
          }
        }
        if (prTarget.project !== null) {
          const pg = getProjectGit(prTarget.project);
          if (isProj) {
            pg.projAdditions += prAdd;
            pg.projDeletions += prDel;
          } else {
            pg.leafAdditions += prAdd;
            pg.leafDeletions += prDel;
            pg.leafPrCount += 1;
          }
        }
      }
      const hasAi =
        Boolean(pr.hasAiCommit) ||
        ((pr.commits?.length ?? 0) === 0 && Boolean(pr.isAiAuthor));
      const hasHuman = Boolean(pr.hasHumanCommit) || !hasAi;
      if (hasAi && hasHuman) {
        da.prAiAndHumanDev += 1;
      } else if (hasAi) {
        if (pr.hasHumanReview) da.prAiDevHumanReview += 1;
        else da.prAiOnly += 1;
      } else {
        da.prHumanOnly += 1;
      }
    }
    for (const c of pr.commits ?? []) {
      const oid = c.oid || "";
      const cDate = runDate(c.committedAt) ?? prDate;
      const cInRange =
        isLifecycle || ((!fFrom || cDate >= fFrom) && (!fTo || cDate <= fTo));
      if (cInRange && prTarget) {
        if (!prTarget.isProjectLevel) {
          const ig = getIssueGit(prTarget.issue);
          if (oid) ig.commits.add(oid);
          else ig.fallbackCommitCount += 1;
        }
        if (prTarget.project !== null) {
          const pg = getProjectGit(prTarget.project);
          if (oid) pg.commits.add(oid);
          else pg.fallbackCommitCount += 1;
        }
      }
      if (oid && seenCommits.has(oid)) continue;
      if (oid) seenCommits.add(oid);
      if (!cInRange) continue;
      getAct(cDate).commits += 1;
    }
  }

  const accumulateStageLeadTimes = (includePredicted, emit) => {
    const durSamples = {
      Decompose: [],
      Spec: [],
      Implement: [],
      Review: [],
      Revise: [],
      Other: [],
    };
    for (const run of runs) {
      if (isExcludedWorkflow(run.workflowName)) continue;
      const runStageTotals = new Map();
      for (const rec of run.records) {
        const ms = rec.durationMs;
        if (ms === undefined || ms <= 0) continue;
        const st = resolveStage(rec, run.workflowName);
        runStageTotals.set(st, (runStageTotals.get(st) ?? 0) + ms / 1000);
      }
      for (const [st, sec] of runStageTotals) {
        if (sec > 0) durSamples[st].push(sec);
      }
    }
    const meanStageDurSec = { ...DEFAULT_STAGE_DURATION_SEC };
    for (const st of STAGES) {
      const xs = durSamples[st];
      if (xs.length > 0) {
        meanStageDurSec[st] = Math.max(
          1,
          Math.round(xs.reduce((a, b) => a + b, 0) / xs.length),
        );
      }
    }

    const events = [];
    for (const run of runs) {
      if (isExcludedWorkflow(run.workflowName)) continue;
      const startMs = Date.parse(run.createdAt);
      const date = runDate(run.createdAt);
      if (Number.isNaN(startMs) || date === null) continue;
      if (run.records.length > 0) {
        const grouped = new Map();
        for (const rec of run.records) {
          const resolved = resolveTarget(rec, run.headBranch);
          if (!resolved) continue;
          const stage = resolveStage(rec, run.workflowName);
          const key = `${resolved.issue}:${stage}`;
          const prev = grouped.get(key);
          grouped.set(key, {
            resolved,
            stage,
            durMs: (prev?.durMs ?? 0) + (rec.durationMs ?? 0),
          });
        }
        for (const g of grouped.values()) {
          events.push({
            startMs,
            date,
            resolved: g.resolved,
            stage: g.stage,
            fallbackSec:
              g.durMs > 0
                ? Math.max(1, Math.round(g.durMs / 1000))
                : meanStageDurSec[g.stage],
          });
        }
      } else if (includePredicted) {
        const resolved = resolveTarget({}, run.headBranch);
        if (!resolved) continue;
        const stage = resolveStage({}, run.workflowName);
        events.push({
          startMs,
          date,
          resolved,
          stage,
          fallbackSec: meanStageDurSec[stage],
        });
      }
    }

    const prsByIssue = new Map();
    const leafSamples = [];
    for (const pr of pullRequests ?? []) {
      const createdMs = Date.parse(pr.createdAt);
      const createdDate = runDate(pr.createdAt);
      if (Number.isNaN(createdMs) || createdDate === null) continue;
      const resolved = resolveTarget(
        { issueNumber: pr.linkedIssueNumber },
        pr.headBranch,
      );
      if (!resolved) continue;
      const mergedRaw = pr.mergedAt ? Date.parse(pr.mergedAt) : NaN;
      const mergedMs = Number.isNaN(mergedRaw) ? null : mergedRaw;
      let firstCommitMs = null;
      for (const c of pr.commits ?? []) {
        const cm = Date.parse(c.committedAt);
        if (!Number.isNaN(cm) && (firstCommitMs === null || cm < firstCommitMs))
          firstCommitMs = cm;
      }
      const hasAi =
        Boolean(pr.hasAiCommit) ||
        ((pr.commits?.length ?? 0) === 0 && Boolean(pr.isAiAuthor));
      const lines = (pr.additions ?? 0) + (pr.deletions ?? 0);
      if (!resolved.isProjectLevel && lines > 0) leafSamples.push(lines);
      const arr = prsByIssue.get(resolved.issue) ?? [];
      arr.push({
        resolved,
        createdMs,
        createdDate,
        mergedMs,
        firstCommitMs,
        hasAi,
        lines,
      });
      prsByIssue.set(resolved.issue, arr);
    }
    leafSamples.sort((a, b) => a - b);
    const medLines =
      leafSamples.length > 0
        ? (leafSamples[Math.floor(leafSamples.length / 2)] ?? 250)
        : 250;
    const lFactor = (lines) => {
      if (lines <= 0 || medLines <= 0) return 1;
      return Math.min(2.2, Math.max(0.55, Math.sqrt(lines / medLines)));
    };

    const record = (date, resolved, stage, sec) => {
      if (!(sec > 0)) return;
      if (!isLifecycle) {
        if (fFrom && date < fFrom) return;
        if (fTo && date > fTo) return;
      }
      if (fProject !== undefined && resolved.project !== fProject) return;
      if (fIssue !== undefined && resolved.issue !== fIssue) return;
      emit(date, stage, Math.min(86_400, sec));
    };

    const decomposeByProj = new Map();
    const nonDecByIssue = new Map();
    const projFollowUps = new Map();
    const pushFollowUp = (proj, ms) => {
      if (proj === null || ms === null || !Number.isFinite(ms)) return;
      const arr = projFollowUps.get(proj) ?? [];
      arr.push(ms);
      projFollowUps.set(proj, arr);
    };

    for (const e of events) {
      if (e.stage === "Decompose") {
        const key = e.resolved.project ?? e.resolved.issue;
        const arr = decomposeByProj.get(key) ?? [];
        arr.push(e);
        decomposeByProj.set(key, arr);
      } else {
        const arr = nonDecByIssue.get(e.resolved.issue) ?? [];
        arr.push(e);
        nonDecByIssue.set(e.resolved.issue, arr);
        pushFollowUp(e.resolved.project, e.startMs);
      }
    }
    for (const prs of prsByIssue.values()) {
      for (const p of prs) {
        pushFollowUp(p.resolved.project, p.firstCommitMs ?? p.createdMs);
      }
    }
    for (const arr of projFollowUps.values()) arr.sort((a, b) => a - b);

    for (const [proj, decs] of decomposeByProj) {
      decs.sort((a, b) => a.startMs - b.startMs);
      const follows = projFollowUps.get(proj) ?? [];
      for (let k = 0; k < decs.length; k++) {
        const cur = decs[k];
        const nextDecMs = decs[k + 1]?.startMs ?? Number.POSITIVE_INFINITY;
        const nextFollowMs =
          follows.find((ms) => ms > cur.startMs) ?? Number.POSITIVE_INFINITY;
        const endMs = Math.min(nextDecMs, nextFollowMs);
        const rawSec =
          Number.isFinite(endMs) && endMs > cur.startMs
            ? (endMs - cur.startMs) / 1000
            : cur.fallbackSec;
        const sec = rawSec <= 900 ? rawSec : cur.fallbackSec + 30;
        record(cur.date, cur.resolved, "Decompose", sec);
      }
    }

    if (includePredicted) {
      const earliestAiProjPr = new Map();
      for (const prs of prsByIssue.values()) {
        for (const p of prs) {
          if (!p.hasAi || p.resolved.project === null) continue;
          const prev = earliestAiProjPr.get(p.resolved.project);
          if (!prev || p.createdMs < prev.createdMs) {
            earliestAiProjPr.set(p.resolved.project, p);
          }
        }
      }
      for (const [proj, firstPr] of earliestAiProjPr) {
        if (decomposeByProj.has(proj)) continue;
        record(
          firstPr.createdDate,
          { issue: proj, project: proj, isProjectLevel: true },
          "Decompose",
          meanStageDurSec.Decompose,
        );
      }
    }

    const allIssueIds = new Set([
      ...nonDecByIssue.keys(),
      ...prsByIssue.keys(),
    ]);
    for (const iss of allIssueIds) {
      const evts = (nonDecByIssue.get(iss) ?? []).sort(
        (a, b) => a.startMs - b.startMs,
      );
      const prs = (prsByIssue.get(iss) ?? []).sort(
        (a, b) => a.createdMs - b.createdMs,
      );
      if (prs.length === 0) {
        for (let k = 0; k < evts.length; k++) {
          const cur = evts[k];
          const next = evts[k + 1];
          const sec =
            next &&
            next.startMs > cur.startMs &&
            next.startMs - cur.startMs <= 86_400_000
              ? (next.startMs - cur.startMs) / 1000
              : cur.fallbackSec;
          record(cur.date, cur.resolved, cur.stage, sec);
        }
        continue;
      }

      const pr0 = prs[0];
      const prCreatedMs = pr0.createdMs;
      const prDate = pr0.createdDate;
      const resolved = pr0.resolved;
      let prMergedMs = null;
      for (const p of prs) {
        if (
          p.mergedMs !== null &&
          p.mergedMs >= prCreatedMs &&
          (prMergedMs === null || p.mergedMs > prMergedMs)
        ) {
          prMergedMs = p.mergedMs;
        }
      }
      const hasAiPr = prs.some((p) => p.hasAi);
      const pre = evts.filter((e) => e.startMs < prCreatedMs);
      const post = evts.filter((e) => e.startMs >= prCreatedMs);

      if (pre.length > 0) {
        for (let k = 0; k < pre.length; k++) {
          const cur = pre[k];
          const endMs =
            k + 1 < pre.length
              ? (pre[k + 1]?.startMs ?? prCreatedMs)
              : prCreatedMs;
          const rawSec =
            endMs > cur.startMs ? (endMs - cur.startMs) / 1000 : cur.fallbackSec;
          const sec =
            cur.stage === "Spec" && rawSec > 900
              ? cur.fallbackSec + 30
              : rawSec;
          record(cur.date, cur.resolved, cur.stage, sec);
        }
      } else if (includePredicted && !resolved.isProjectLevel && hasAiPr) {
        const implBase = meanStageDurSec.Implement * lFactor(pr0.lines);
        const commitSpan =
          pr0.firstCommitMs !== null && pr0.firstCommitMs < prCreatedMs
            ? Math.min(7200, (prCreatedMs - pr0.firstCommitMs) / 1000)
            : 0;
        record(prDate, resolved, "Spec", meanStageDurSec.Spec);
        record(
          prDate,
          resolved,
          "Implement",
          Math.max(implBase, commitSpan + implBase * 0.5),
        );
      }

      if (prMergedMs !== null && prMergedMs > prCreatedMs) {
        const inWin = post.filter((e) => e.startMs <= prMergedMs);
        const afterWin = post.filter((e) => e.startMs > prMergedMs);
        if (inWin.length > 0) {
          const first = inWin[0];
          if (first.startMs > prCreatedMs) {
            record(
              prDate,
              resolved,
              first.stage,
              (first.startMs - prCreatedMs) / 1000,
            );
          }
          for (let j = 0; j < inWin.length; j++) {
            const cur = inWin[j];
            const endMs =
              j + 1 < inWin.length
                ? (inWin[j + 1]?.startMs ?? prMergedMs)
                : prMergedMs;
            record(
              cur.date,
              cur.resolved,
              cur.stage,
              Math.max(1, (endMs - cur.startMs) / 1000),
            );
          }
        } else if (
          evts.length > 0 ||
          decomposeByProj.has(iss) ||
          (includePredicted && hasAiPr)
        ) {
          record(
            prDate,
            resolved,
            "Review",
            (prMergedMs - prCreatedMs) / 1000,
          );
        }
        for (const e of afterWin) {
          record(e.date, e.resolved, e.stage, e.fallbackSec);
        }
      } else if (post.length > 0) {
        const first = post[0];
        if (first.startMs > prCreatedMs) {
          record(
            prDate,
            resolved,
            first.stage,
            (first.startMs - prCreatedMs) / 1000,
          );
        }
        for (let j = 0; j < post.length; j++) {
          const cur = post[j];
          const next = post[j + 1];
          const sec =
            next && next.startMs > cur.startMs
              ? (next.startMs - cur.startMs) / 1000
              : cur.fallbackSec;
          record(cur.date, cur.resolved, cur.stage, sec);
        }
      } else if (includePredicted && !resolved.isProjectLevel && hasAiPr) {
        record(prDate, resolved, "Review", meanStageDurSec.Review);
      }
    }
  };

  accumulateStageLeadTimes(false, (date, stage, sec) => {
    const da = getAct(date);
    da.measuredStageLeadSec[stage] += sec;
    if (!predEnabled) {
      da.stageLeadSec[stage] += sec;
    }
  });
  if (predEnabled) {
    accumulateStageLeadTimes(true, (date, stage, sec) => {
      getAct(date).stageLeadSec[stage] += sec;
    });
  }

  const toGitFields = (g) => {
    const add = g
      ? g.leafPrCount > 0
        ? g.leafAdditions
        : g.projAdditions
      : 0;
    const del = g
      ? g.leafPrCount > 0
        ? g.leafDeletions
        : g.projDeletions
      : 0;
    const cnt = g ? g.commits.size + g.fallbackCommitCount : 0;
    return {
      commitCount: cnt,
      additions: add,
      deletions: del,
      changedLines: add + del,
    };
  };

  const projectDtos = [...projects.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([n, p]) => ({
      projectNumber: n,
      totals: toTotals(p.acc),
      stages: toStageCosts(p.stages),
      issues: [...issues.entries()]
        .filter(([, i]) => i.project === n)
        .sort((a, b) => a[0] - b[0])
        .map(([num, i]) => ({
          issueNumber: num,
          totals: toTotals(i.acc),
          ...toGitFields(issueGit.get(num)),
        })),
      ...toGitFields(projectGit.get(n)),
    }));
  const standalone = [...issues.entries()]
    .filter(([, i]) => i.project === null)
    .sort((a, b) => a[0] - b[0])
    .map(([num, i]) => ({
      issueNumber: num,
      totals: toTotals(i.acc),
      ...toGitFields(issueGit.get(num)),
    }));
  const daily = [...dailyMap.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([date, d]) => ({
      date,
      totalCostUsd: Math.max(0, d.cost),
      runCount: d.runs.size,
    }));
  const avg = (xs) =>
    xs.length === 0
      ? 0
      : xs.reduce((s, x) => s + x.totals.totalCostUsd, 0) / xs.length;
  const allIssues = [...projectDtos.flatMap((p) => p.issues), ...standalone];

  const observed = [...actMap.keys()].sort();
  const fStart = !isLifecycle ? isoDay(fFrom) : null;
  const fEnd = !isLifecycle ? isoDay(fTo) : null;
  let dates = [];
  if (fStart && fEnd && fStart <= fEnd) {
    dates = expandDateSpan(fStart, fEnd);
  } else if (observed.length > 0) {
    const start = fStart && fStart < observed[0] ? fStart : observed[0];
    const end =
      fEnd && fEnd > observed[observed.length - 1]
        ? fEnd
        : observed[observed.length - 1];
    dates = expandDateSpan(start, end);
  }
  if (dates.length === 0 && observed.length > 0) dates = observed;
  const rnd = (n) => Math.max(0, Math.round(n));
  const pos = (n) => Math.max(0, n);
  const dailyActivity = dates.map((d) => {
    const a = actMap.get(d) ?? newDayAct();
    return {
      date: d,
      totalCostUsd: pos(a.cost),
      runCount: rnd(a.runs.size),
      uncachedTokens: rnd(a.input + a.output),
      inputTokens: rnd(a.input),
      outputTokens: rnd(a.output),
      cachedTokens: rnd(a.cacheRead + a.cacheCreate),
      cacheReadInputTokens: rnd(a.cacheRead),
      cacheCreationInputTokens: rnd(a.cacheCreate),
      pullRequestCount: rnd(a.prs),
      leafPullRequestCount: rnd(a.prsLeaf),
      projectPullRequestCount: rnd(a.prsProj),
      commitCount: rnd(a.commits),
      additions: rnd(a.additions),
      deletions: rnd(a.deletions),
      changedLines: rnd(a.additions + a.deletions),
      prAiOnlyCount: rnd(a.prAiOnly),
      prAiDevHumanReviewCount: rnd(a.prAiDevHumanReview),
      prAiAndHumanDevCount: rnd(a.prAiAndHumanDev),
      prHumanOnlyCount: rnd(a.prHumanOnly),
      stageDecomposeUsd: pos(a.stages.Decompose),
      stageSpecUsd: pos(a.stages.Spec),
      stageImplementUsd: pos(a.stages.Implement),
      stageReviewUsd: pos(a.stages.Review),
      stageReviseUsd: pos(a.stages.Revise),
      stageOtherUsd: pos(a.stages.Other),
      stageDecomposeSec: rnd(a.stageLeadSec.Decompose),
      stageSpecSec: rnd(a.stageLeadSec.Spec),
      stageImplementSec: rnd(a.stageLeadSec.Implement),
      stageReviewSec: rnd(a.stageLeadSec.Review),
      stageReviseSec: rnd(a.stageLeadSec.Revise),
      stageOtherSec: rnd(a.stageLeadSec.Other),
      measuredCostUsd: pos(a.measuredCost),
      measuredRunCount: rnd(a.measuredRuns.size),
      measuredUncachedTokens: rnd(a.measuredInput + a.measuredOutput),
      measuredInputTokens: rnd(a.measuredInput),
      measuredOutputTokens: rnd(a.measuredOutput),
      measuredCachedTokens: rnd(a.measuredCacheRead + a.measuredCacheCreate),
      measuredCacheReadInputTokens: rnd(a.measuredCacheRead),
      measuredCacheCreationInputTokens: rnd(a.measuredCacheCreate),
      measuredStageDecomposeUsd: pos(a.measuredStages.Decompose),
      measuredStageSpecUsd: pos(a.measuredStages.Spec),
      measuredStageImplementUsd: pos(a.measuredStages.Implement),
      measuredStageReviewUsd: pos(a.measuredStages.Review),
      measuredStageReviseUsd: pos(a.measuredStages.Revise),
      measuredStageOtherUsd: pos(a.measuredStages.Other),
      measuredStageDecomposeSec: rnd(a.measuredStageLeadSec.Decompose),
      measuredStageSpecSec: rnd(a.measuredStageLeadSec.Spec),
      measuredStageImplementSec: rnd(a.measuredStageLeadSec.Implement),
      measuredStageReviewSec: rnd(a.measuredStageLeadSec.Review),
      measuredStageReviseSec: rnd(a.measuredStageLeadSec.Revise),
      measuredStageOtherSec: rnd(a.measuredStageLeadSec.Other),
    };
  });

  let periodLabel = "全期間";
  if (fProject !== undefined) {
    periodLabel = `Project #${fProject} (全期間)`;
  } else if (fIssue !== undefined) {
    periodLabel = `Issue #${fIssue} (全期間)`;
  } else if (dailyActivity.length > 0) {
    const first = dailyActivity[0].date;
    const last = dailyActivity[dailyActivity.length - 1].date;
    periodLabel =
      first === last
        ? first
        : `${first} 〜 ${last} (${dailyActivity.length}日間)`;
  } else if (fFrom || fTo) {
    periodLabel = `${fFrom ?? "*"} 〜 ${fTo ?? "*"}`;
  }
  const summary = {
    periodLabel,
    completedProjectCount: completedProjects.size,
    completedIssueCount: completedIssues.size,
    totalAdditions: dailyActivity.reduce((s, d) => s + d.additions, 0),
    totalDeletions: dailyActivity.reduce((s, d) => s + d.deletions, 0),
    predictedRecordCount,
    usedAnthropicApi,
    measuredTotals: toTotals(measuredTotal),
  };

  return {
    totals: toTotals(total),
    stages: toStageCosts(stages),
    daily,
    projects: projectDtos,
    standaloneIssues: standalone,
    projectAverageCostUsd: avg(projectDtos),
    issueAverageCostUsd: avg(allIssues),
    dailyActivity,
    summary,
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

const renderJson = (result) => `${JSON.stringify(result, null, 2)}\n`;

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

function issueRefHtml(n, targetRepoSlug, stopPropagation = false) {
  const cleanRepo =
    targetRepoSlug && /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(targetRepoSlug)
      ? targetRepoSlug
      : undefined;
  if (!cleanRepo) return `#${n}`;
  const stopAttr = stopPropagation ? ' onclick="event.stopPropagation()"' : "";
  return `<a class="ilink" href="https://github.com/${esc(cleanRepo)}/issues/${n}" target="_blank" rel="noopener noreferrer"${stopAttr}>#${n}</a>`;
}

function renderHtml(result, titles, targetRepoSlug) {
  const t = result.totals;
  const sum = result.summary;
  const mt = sum?.measuredTotals ?? t;
  const periodLabel =
    sum?.periodLabel ??
    (result.daily.length > 0
      ? `${result.daily[0]?.date ?? ""} 〜 ${result.daily[result.daily.length - 1]?.date ?? ""}`
      : "データなし");
  const compProj = sum?.completedProjectCount ?? 0;
  const compIssue = sum?.completedIssueCount ?? 0;
  const addLines = sum?.totalAdditions ?? 0;
  const delLines = sum?.totalDeletions ?? 0;
  const predCnt = sum?.predictedRecordCount ?? 0;
  const usedApi = sum?.usedAnthropicApi ?? false;

  const kpi = (label, v, opts) =>
    `<div class="kpi"><div class="kpi-lbl">${esc(label)}</div><b class="mono${opts?.cls ? ` ${opts.cls}` : ""}"${opts?.id ? ` id="${opts.id}"` : ""}>${esc(v)}</b>${opts?.sub ? `<span class="kpi-sub mono">${esc(opts.sub)}</span>` : ""}</div>`;

  const costSub = usedApi
    ? `Anthropic API補正込 (実測ログ ${usd(mt.totalCostUsd)})`
    : predCnt > 0
      ? `予測補完+${predCnt}件 (実測ログ ${usd(mt.totalCostUsd)})`
      : `${t.runCount.toLocaleString("ja-JP")} 実行`;

  const kpis = [
    kpi("Project 達成数", `${compProj.toLocaleString("ja-JP")} 件`, {
      sub: `集計対象 ${result.projects.length.toLocaleString("ja-JP")} 件`,
    }),
    kpi("Issue 消化数", `${compIssue.toLocaleString("ja-JP")} 件`, {
      sub: `単体 ${result.standaloneIssues.length.toLocaleString("ja-JP")} 件`,
    }),
    kpi("プラス差分", `+${addLines.toLocaleString("ja-JP")} 行`, { cls: "pos" }),
    kpi("行数マイナス差分", `-${delLines.toLocaleString("ja-JP")} 行`, {
      cls: "neg",
    }),
    kpi("合計 (USD)", usd(t.totalCostUsd), { id: "top-kpi-cost", sub: costSub }),
    kpi("Project 平均", usd(result.projectAverageCostUsd)),
    kpi("Issue 平均", usd(result.issueAverageCostUsd)),
    kpi("総トークン", totalTokens(t).toLocaleString("ja-JP"), {
      id: "top-kpi-tokens",
    }),
    kpi("キャッシュ読取率", `${(t.cacheReadRate * 100).toFixed(1)}%`, {
      id: "top-kpi-rate",
    }),
  ].join("");

  const head = (cols) =>
    `<tr>${cols.map((c) => `<th class="s">${esc(c)}</th>`).join("")}</tr>`;
  const diffHtml = (lines, add, del) => {
    if (lines === 0 && add === 0 && del === 0) return "0";
    return `${lines.toLocaleString("ja-JP")}<span class="diff-sub">(<span class="pos">+${add.toLocaleString("ja-JP")}</span>/<span class="neg">-${del.toLocaleString("ja-JP")}</span>)</span>`;
  };
  const cells = (
    cost,
    lines,
    add,
    del,
    commits,
    runs,
    turns,
    tokens,
    sortable = false,
  ) => {
    const td = (shown, v) =>
      `<td${sortable ? ` data-v="${v}"` : ""}>${shown}</td>`;
    return [
      td(usd(cost), cost),
      td(diffHtml(lines, add, del), lines),
      td(String(commits), commits),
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
      const pAdd = p.additions ?? 0;
      const pDel = p.deletions ?? 0;
      const pLines = p.changedLines ?? pAdd + pDel;
      const pCommits = p.commitCount ?? 0;
      const pSum = p.issues.reduce(
        (a, i) => {
          const iAdd = i.additions ?? 0;
          const iDel = i.deletions ?? 0;
          const iLines = i.changedLines ?? iAdd + iDel;
          return {
            cost: a.cost + i.totals.totalCostUsd,
            add: a.add + iAdd,
            del: a.del + iDel,
            lines: a.lines + iLines,
            commits: a.commits + (i.commitCount ?? 0),
            runs: a.runs + i.totals.runCount,
            turns: a.turns + i.totals.numTurns,
            tokens: a.tokens + totalTokens(i.totals),
          };
        },
        {
          cost: 0,
          add: 0,
          del: 0,
          lines: 0,
          commits: 0,
          runs: 0,
          turns: 0,
          tokens: 0,
        },
      );
      const own = {
        cost: Math.max(0, p.totals.totalCostUsd - pSum.cost),
        add: Math.max(0, pAdd - pSum.add),
        del: Math.max(0, pDel - pSum.del),
        lines: Math.max(0, pLines - pSum.lines),
        commits: Math.max(0, pCommits - pSum.commits),
        runs: Math.max(0, p.totals.runCount - pSum.runs),
        turns: Math.max(0, p.totals.numTurns - pSum.turns),
        tokens: Math.max(0, totalTokens(p.totals) - pSum.tokens),
      };
      const plainProj = `#${n}${titles?.get(n) !== undefined ? ` ${titles.get(n)}` : ""}`;
      const child = (labelHtml, c) =>
        `<tr class="c" data-parent="${n}" hidden><td>${labelHtml}</td>${cells(c.cost, c.lines, c.add, c.del, c.commits, c.runs, c.turns, c.tokens)}</tr>`;
      return [
        `<tr class="p" data-id="${n}"><td data-v="${esc(plainProj)}">▶ ${issueRefHtml(n, targetRepoSlug, true)}${titleSuffix(n)}</td>${cells(p.totals.totalCostUsd, pLines, pAdd, pDel, pCommits, p.totals.runCount, p.totals.numTurns, totalTokens(p.totals), true)}</tr>`,
        child("親自身・統合 PR", own),
        ...p.issues.map((i) => {
          const cAdd = i.additions ?? 0;
          const cDel = i.deletions ?? 0;
          const cLines = i.changedLines ?? cAdd + cDel;
          return child(
            `子 ${issueRefHtml(i.issueNumber, targetRepoSlug)}${titleSuffix(i.issueNumber)}`,
            {
              cost: i.totals.totalCostUsd,
              add: cAdd,
              del: cDel,
              lines: cLines,
              commits: i.commitCount ?? 0,
              runs: i.totals.runCount,
              turns: i.totals.numTurns,
              tokens: totalTokens(i.totals),
            },
          );
        }),
      ].join("");
    })
    .join("");
  const projectTable = `<table id="project-table"><thead>${head(["Project / 行", "USD", "変更行数", "コミット", "Run", "ターン", "トークン"])}</thead><tbody>${pBody}</tbody></table>`;

  const iBody = result.standaloneIssues
    .map((i) => {
      const n = i.issueNumber;
      const iAdd = i.additions ?? 0;
      const iDel = i.deletions ?? 0;
      const iLines = i.changedLines ?? iAdd + iDel;
      const iCommits = i.commitCount ?? 0;
      const plainLabel = `#${n}${titles?.get(n) !== undefined ? ` ${titles.get(n)}` : ""}`;
      const htmlLabel = `${issueRefHtml(n, targetRepoSlug)}${titleSuffix(n)}`;
      return `<tr><td data-v="${esc(plainLabel)}">${htmlLabel}</td>${cells(i.totals.totalCostUsd, iLines, iAdd, iDel, iCommits, i.totals.runCount, i.totals.numTurns, totalTokens(i.totals), true)}</tr>`;
    })
    .join("");
  const issueTable = `<table id="issue-table"><thead>${head(["Issue", "USD", "変更行数", "コミット", "Run", "ターン", "トークン"])}</thead><tbody>${iBody}</tbody></table>`;

  const basisToggle =
    predCnt > 0 || usedApi
      ? `<div class="tgrp" role="group" aria-label="データ基準"><button type="button" data-basis="est" class="tbtn on">推定補完込</button><button type="button" data-basis="log" class="tbtn">実測ログのみ</button></div>`
      : "";

  const embedded = safeJson({
    csv: renderCsv(result, titles),
    json: renderJson(result),
    dailyActivity: result.dailyActivity ?? [],
    kpiMeta: {
      estimated: {
        cost: t.totalCostUsd,
        tokens: totalTokens(t),
        rate: t.cacheReadRate,
      },
      measured: {
        cost: mt.totalCostUsd,
        tokens: totalTokens(mt),
        rate: mt.cacheReadRate,
      },
    },
  });
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>Cost Dashboard</title>
<style>${STYLE}</style></head><body>
<div class="topbar"><div class="title-grp"><h1>Cost Dashboard</h1><span id="period-badge" class="period-pill mono"><span class="period-lbl">集計期間</span>${esc(periodLabel)}</span></div><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${basisToggle}<section id="downloads" style="display:inline-flex;gap:4px"><button id="dl-csv" type="button">CSV ダウンロード</button><button id="dl-json" type="button">JSON ダウンロード</button></section></div></div>
<section id="kpis" class="kpis">${kpis}</section>
<section id="daily"><div class="cgrid"><div id="chart-act-cost" class="ccard"></div><div id="chart-act-tokens" class="ccard"></div><div id="chart-cache-hit" class="ccard"></div><div id="chart-pr-share" class="ccard"></div><div id="stages" class="ccard"></div><div id="chart-stage-leadtime" class="ccard"></div></div></section>
<div class="tgrid"><section id="projects" class="tcard"><h2><span>Project</span><span class="badge mono">${result.projects.length} 件</span></h2><div class="tscroll">${projectTable}</div></section><section id="issues" class="tcard"><h2><span>単体 Issue</span><span class="badge mono">${result.standaloneIssues.length} 件</span></h2><div class="tscroll">${issueTable}</div></section></div>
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

function loadJsonlByKey(jsonlPath, keyField) {
  const map = new Map();
  const otherLines = [];
  if (!existsSync(jsonlPath)) return { map, otherLines };
  for (const line of readFileSync(jsonlPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj?.repo !== repoSlug) {
        otherLines.push(trimmed);
      } else if (Number.isSafeInteger(obj[keyField])) {
        map.set(obj[keyField], obj);
      }
    } catch {
      // ignore corrupted line
    }
  }
  return { map, otherLines };
}

function saveJsonlByKey(jsonlPath, otherLines, repoMap, keyField) {
  const sorted = [...repoMap.values()].sort(
    (a, b) => a[keyField] - b[keyField],
  );
  const lines = [
    ...otherLines,
    ...sorted.map((entry) => JSON.stringify(entry)),
  ];
  const tmpPath = `${jsonlPath}.tmp.${process.pid}`;
  writeFileSync(tmpPath, `${lines.join("\n")}\n`, "utf8");
  renameSync(tmpPath, jsonlPath);
}

function loadPullsMeta(metaPath) {
  if (!existsSync(metaPath)) return {};
  try {
    return JSON.parse(readFileSync(metaPath, "utf8")) || {};
  } catch {
    return {};
  }
}

async function syncPullRequests(pullsPath, metaPath, minDate, aiLabel) {
  const { map: cachedPrs, otherLines } = loadJsonlByKey(pullsPath, "number");
  const allMeta = loadPullsMeta(metaPath);
  const repoMeta = allMeta[repoSlug] || {};
  const schemaOk = repoMeta.schemaVersion === PULLS_SCHEMA_VERSION;
  const canIncremental =
    schemaOk &&
    cachedPrs.size > 0 &&
    typeof repoMeta.coveredFrom === "string" &&
    repoMeta.coveredFrom <= minDate &&
    typeof repoMeta.maxUpdatedAt === "string";

  const orderField = canIncremental ? "UPDATED_AT" : "CREATED_AT";
  let cursor = null;
  let dirty = !schemaOk;
  let newestUpdatedAt = schemaOk ? repoMeta.maxUpdatedAt || "" : "";

  const normalizePrNode = (node) => {
    const labels = (node.labels?.nodes ?? [])
      .map((l) => l?.name)
      .filter(Boolean);
    const commits = (node.commits?.nodes ?? [])
      .map((n) => n?.commit)
      .filter(Boolean)
      .map((c) => ({
        oid: String(c.oid || ""),
        committedAt: String(c.committedDate || node.createdAt || ""),
        isAiAuthor: isAiCommitAuthor(c.author),
      }));
    const prIsAi = isAiActor(node.author) || labels.includes(aiLabel);
    const hasAiCommit =
      commits.some((c) => c.isAiAuthor) || (commits.length === 0 && prIsAi);
    const hasHumanCommit =
      commits.some((c) => !c.isAiAuthor) || (commits.length === 0 && !prIsAi);
    const humanReviewed = (node.reviews?.nodes ?? []).some(
      (r) => r?.author && !isAiActor(r.author),
    );
    const humanMerged = Boolean(node.mergedBy && !isAiActor(node.mergedBy));
    const openNeedsHuman =
      !node.mergedAt && labels.includes("auto-release:blocked");
    return {
      repo: repoSlug,
      number: node.number,
      createdAt: String(node.createdAt || ""),
      updatedAt: String(node.updatedAt || node.createdAt || ""),
      mergedAt: node.mergedAt ? String(node.mergedAt) : null,
      headBranch: String(node.headRefName || ""),
      additions: Number.isSafeInteger(node.additions) ? node.additions : 0,
      deletions: Number.isSafeInteger(node.deletions) ? node.deletions : 0,
      isAiAuthor: prIsAi,
      hasAiCommit,
      hasHumanCommit,
      hasHumanReview: humanReviewed || humanMerged || openNeedsHuman,
      commits,
    };
  };

  try {
    for (let page = 0; page < 40; page++) {
      const data = await ghGraphql(
        `query($owner: String!, $name: String!, $after: String) {
          repository(owner: $owner, name: $name) {
            pullRequests(first: 50, orderBy: { field: ${orderField}, direction: DESC }, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes {
                number
                createdAt
                updatedAt
                mergedAt
                headRefName
                additions
                deletions
                author { login __typename }
                mergedBy { login __typename }
                labels(first: 20) { nodes { name } }
                reviews(first: 30) { nodes { author { login __typename } state } }
                commits(first: 50) {
                  nodes {
                    commit {
                      oid
                      committedDate
                      author { name email user { login __typename } }
                    }
                  }
                }
              }
            }
          }
        }`,
        { owner: repoOwner, name: repoName, after: cursor },
      );
      const conn = data?.repository?.pullRequests;
      const nodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
      if (nodes.length === 0) break;
      let stop = false;
      for (const node of nodes) {
        if (!node || !Number.isSafeInteger(node.number)) continue;
        const norm = normalizePrNode(node);
        if (norm.updatedAt > newestUpdatedAt) newestUpdatedAt = norm.updatedAt;
        if (canIncremental && norm.updatedAt <= repoMeta.maxUpdatedAt) {
          stop = true;
          break;
        }
        cachedPrs.set(norm.number, norm);
        dirty = true;
        if (!canIncremental) {
          const cDay = runDate(norm.createdAt);
          if (cDay && cDay < minDate) {
            stop = true;
          }
        }
      }
      if (stop || !conn?.pageInfo?.hasNextPage) break;
      cursor = conn.pageInfo.endCursor;
    }
    if (dirty || !allMeta[repoSlug]) {
      saveJsonlByKey(pullsPath, otherLines, cachedPrs, "number");
      const prevCovered = schemaOk ? repoMeta.coveredFrom : null;
      allMeta[repoSlug] = {
        schemaVersion: PULLS_SCHEMA_VERSION,
        coveredFrom:
          prevCovered && prevCovered < minDate ? prevCovered : minDate,
        maxUpdatedAt: newestUpdatedAt,
      };
      writeFileSync(metaPath, `${JSON.stringify(allMeta, null, 2)}\n`, "utf8");
    }
  } catch {
    // Proceed with cached PRs (or empty list in minimal mocks)
  }
  return [...cachedPrs.values()];
}

async function fetchAnthropicDaily(startIso, endIso, apiKey, cacheFilePath) {
  if (!apiKey) return [];
  let workspaceId = (process.env.ANTHROPIC_WORKSPACE_ID || "").trim();
  if (!workspaceId) {
    try {
      const out = await runGh([
        "variable",
        "get",
        "ANTHROPIC_WORKSPACE_ID",
        "-R",
        repoSlug,
      ]);
      workspaceId = out.trim();
    } catch {
      workspaceId = "";
    }
  }
  const startingAt = `${startIso}T00:00:00Z`;
  const endingAt = `${shiftDays(endIso, 1)}T00:00:00Z`;
  const headers = {
    "x-api-key": apiKey,
    "anthropic-version": "2023-06-01",
  };
  const byDate = new Map();
  const ensureDay = (d) => {
    const cur = byDate.get(d) ?? {
      date: d,
      totalCostUsd: 0,
      uncachedInputTokens: 0,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    byDate.set(d, cur);
    return cur;
  };

  try {
    // 1. Messages Usage Report (tokens)
    let pageToken = "";
    for (let p = 0; p < 15; p++) {
      const qs = new URLSearchParams({
        starting_at: startingAt,
        ending_at: endingAt,
        bucket_width: "1d",
        limit: "31",
      });
      if (workspaceId) qs.append("group_by[]", "workspace_id");
      if (pageToken) qs.set("page", pageToken);
      const res = await fetch(
        `https://api.anthropic.com/v1/organizations/usage_report/messages?${qs.toString()}`,
        { headers },
      );
      if (!res.ok) break;
      const body = await res.json();
      for (const bucket of body?.data ?? []) {
        const d = runDate(bucket?.starting_at || "");
        if (!d) continue;
        for (const r of bucket?.results ?? []) {
          if (workspaceId && r?.workspace_id && r.workspace_id !== workspaceId)
            continue;
          const day = ensureDay(d);
          day.uncachedInputTokens += Number(r?.uncached_input_tokens ?? 0) || 0;
          day.outputTokens += Number(r?.output_tokens ?? 0) || 0;
          day.cacheReadInputTokens +=
            Number(r?.cache_read_input_tokens ?? 0) || 0;
          const cc = r?.cache_creation;
          day.cacheCreationInputTokens +=
            cc && typeof cc === "object"
              ? (Number(cc.ephemeral_5m_input_tokens ?? 0) || 0) +
                (Number(cc.ephemeral_1h_input_tokens ?? 0) || 0) +
                (Number(cc.input_tokens ?? 0) || 0)
              : Number(r?.cache_creation_input_tokens ?? 0) || 0;
        }
      }
      if (!body?.has_more || !body?.next_page) break;
      pageToken = body.next_page;
    }

    // 2. Cost Report (USD in cents decimal string)
    pageToken = "";
    for (let p = 0; p < 15; p++) {
      const qs = new URLSearchParams({
        starting_at: startingAt,
        ending_at: endingAt,
        bucket_width: "1d",
        limit: "31",
      });
      if (workspaceId) qs.append("group_by[]", "workspace_id");
      if (pageToken) qs.set("page", pageToken);
      const res = await fetch(
        `https://api.anthropic.com/v1/organizations/cost_report?${qs.toString()}`,
        { headers },
      );
      if (!res.ok) break;
      const body = await res.json();
      for (const bucket of body?.data ?? []) {
        const d = runDate(bucket?.starting_at || "");
        if (!d) continue;
        for (const r of bucket?.results ?? []) {
          if (workspaceId && r?.workspace_id && r.workspace_id !== workspaceId)
            continue;
          const day = ensureDay(d);
          const usdVal =
            r?.cost_usd !== undefined
              ? Number(r.cost_usd) || 0
              : (Number(r?.amount ?? 0) || 0) / 100;
          day.totalCostUsd += usdVal;
        }
      }
      if (!body?.has_more || !body?.next_page) break;
      pageToken = body.next_page;
    }

    const list = [...byDate.values()].sort((a, b) =>
      a.date < b.date ? -1 : 1,
    );
    if (list.length > 0) {
      writeFileSync(cacheFilePath, `${JSON.stringify(list, null, 2)}\n`, "utf8");
    }
    return list;
  } catch {
    if (existsSync(cacheFilePath)) {
      try {
        return JSON.parse(readFileSync(cacheFilePath, "utf8")) || [];
      } catch {
        return [];
      }
    }
    return [];
  }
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

async function fetchIssueMetadata(issueNumbers, minDate) {
  const titles = new Map();
  const parentMap = new Map();
  const stateMap = new Map();
  const recordState = (num, stateStr, closedAtStr, isProj) => {
    const prev = stateMap.get(num);
    stateMap.set(num, {
      issueNumber: num,
      isClosed: String(stateStr || "").toUpperCase() === "CLOSED" || Boolean(prev?.isClosed),
      closedAt: closedAtStr || prev?.closedAt || null,
      isProject: Boolean(isProj) || Boolean(prev?.isProject),
    });
  };

  const unique = [...new Set(issueNumbers)].filter(
    (n) => Number.isSafeInteger(n) && n > 0,
  );
  for (let i = 0; i < unique.length; i += 40) {
    const batch = unique.slice(i, i + 40);
    const fields = batch
      .map(
        (n) =>
          `i${n}: issueOrPullRequest(number: ${n}) { ... on Issue { number title state closedAt parent { number title state closedAt } subIssues(first: 50) { totalCount nodes { number title state closedAt } } } }`,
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
        const subNodes = node.subIssues?.nodes ?? [];
        const hasSubs =
          (node.subIssues?.totalCount ?? 0) > 0 || subNodes.length > 0;
        recordState(node.number, node.state, node.closedAt, hasSubs);
        if (node.parent && Number.isSafeInteger(node.parent.number)) {
          parentMap.set(node.number, node.parent.number);
          if (typeof node.parent.title === "string")
            titles.set(node.parent.number, node.parent.title);
          recordState(
            node.parent.number,
            node.parent.state,
            node.parent.closedAt,
            true,
          );
        } else if (!parentMap.has(node.number)) {
          parentMap.set(node.number, null);
        }
        for (const sub of subNodes) {
          if (sub && Number.isSafeInteger(sub.number)) {
            parentMap.set(sub.number, node.number);
            if (typeof sub.title === "string") titles.set(sub.number, sub.title);
            recordState(sub.number, sub.state, sub.closedAt, false);
          }
        }
      }
    } catch {
      // Continue if GraphQL sub_issues fails
    }
  }

  // Also scan recently closed issues so standalone/human-completed issues in period are counted
  try {
    let cursor = null;
    for (let page = 0; page < 6; page++) {
      const data = await ghGraphql(
        `query($owner: String!, $name: String!, $after: String) {
          repository(owner: $owner, name: $name) {
            issues(states: [CLOSED], first: 50, orderBy: { field: UPDATED_AT, direction: DESC }, after: $after) {
              pageInfo { hasNextPage endCursor }
              nodes {
                number
                title
                state
                closedAt
                updatedAt
                parent { number title state closedAt }
                subIssues(first: 1) { totalCount }
              }
            }
          }
        }`,
        { owner: repoOwner, name: repoName, after: cursor },
        ["GraphQL-Features: sub_issues"],
      );
      const conn = data?.repository?.issues;
      const nodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
      if (nodes.length === 0) break;
      let stop = false;
      for (const node of nodes) {
        if (!node || !Number.isSafeInteger(node.number)) continue;
        const uDay = runDate(node.updatedAt || node.closedAt || "");
        if (uDay && uDay < minDate) {
          stop = true;
          break;
        }
        if (typeof node.title === "string") titles.set(node.number, node.title);
        const isProj = (node.subIssues?.totalCount ?? 0) > 0;
        recordState(node.number, node.state, node.closedAt, isProj);
        if (node.parent && Number.isSafeInteger(node.parent.number)) {
          parentMap.set(node.number, node.parent.number);
          if (typeof node.parent.title === "string")
            titles.set(node.parent.number, node.parent.title);
          recordState(
            node.parent.number,
            node.parent.state,
            node.parent.closedAt,
            true,
          );
        }
      }
      if (stop || !conn?.pageInfo?.hasNextPage) break;
      cursor = conn.pageInfo.endCursor;
    }
  } catch {
    // Optional query; ignore in minimal mocks
  }

  const relations = [...parentMap.entries()].map(
    ([issueNumber, parentIssueNumber]) => ({
      issueNumber,
      parentIssueNumber,
    }),
  );
  return { titles, relations, issueStates: [...stateMap.values()] };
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
const pullsFile = join(cacheDir, "pulls.jsonl");
const pullsMetaFile = join(cacheDir, "pulls-meta.json");
const anthropicCacheFile = join(cacheDir, "anthropic-daily.json");
const { map: cachedRuns, otherLines: otherRepoLines } = loadJsonlByKey(
  cacheFile,
  "runId",
);
const { aiLabel, branchPatterns } = loadRepoConfig();

const fetchStart = lifecycle
  ? shiftDays(today, -89)
  : (filterFrom ?? shiftDays(filterTo || today, -89));
const fetchEnd = lifecycle ? today : (filterTo || today);
const windows = buildDateWindows(fetchStart, fetchEnd, 15);

const [remoteRuns, pullRequests, anthropicDaily] = await Promise.all([
  listCandidateRuns(windows),
  syncPullRequests(pullsFile, pullsMetaFile, fetchStart, aiLabel),
  fetchAnthropicDaily(fetchStart, fetchEnd, adminKey, anthropicCacheFile),
]);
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
  saveJsonlByKey(cacheFile, otherRepoLines, cachedRuns, "runId");
}

// Keep ALL cached runs for baseline learning & prediction; aggregate() applies date/target filtering
const allParsedRuns = [];
const candidateIssues = new Set();
if (projectOpt !== undefined) candidateIssues.add(projectOpt);
if (issueOpt !== undefined) candidateIssues.add(issueOpt);

for (const entry of cachedRuns.values()) {
  const records = (entry.lines ?? [])
    .map((l) => parseClaudeUsageLine(l))
    .filter(Boolean);
  allParsedRuns.push({
    runId: entry.runId,
    createdAt: entry.createdAt,
    headBranch: entry.headBranch,
    workflowName: entry.workflowName,
    records,
  });
  if (records.length === 0) continue;
  const d = runDate(entry.createdAt);
  const inWindow =
    lifecycle ||
    (d !== null &&
      (!filterFrom || d >= filterFrom) &&
      (!filterTo || d <= filterTo));
  if (inWindow) {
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
}

for (const pr of pullRequests) {
  const d = runDate(pr.createdAt);
  const inWindow =
    lifecycle ||
    (d !== null &&
      (!filterFrom || d >= filterFrom) &&
      (!filterTo || d <= filterTo));
  if (!inWindow) continue;
  const prIssue = extractIssueFromBranch(pr.headBranch, [
    branchPatterns.projectBase,
    branchPatterns.issue,
    branchPatterns.childIssue,
  ]);
  if (prIssue) candidateIssues.add(prIssue);
}

const { titles, relations, issueStates } = await fetchIssueMetadata(
  [...candidateIssues],
  fetchStart,
);

const result = aggregate({
  runs: allParsedRuns,
  relations,
  branchPatterns,
  filter: {
    from: filterFrom,
    to: filterTo,
    project: projectOpt,
    issue: issueOpt,
  },
  pullRequests,
  issueStates,
  anthropicDaily,
  enablePrediction,
});

const htmlPath = join(cacheDir, "cost-dashboard.html");
const csvPath = join(cacheDir, "cost-dashboard.csv");
const jsonPath = join(cacheDir, "cost-dashboard.json");

writeFileSync(htmlPath, renderHtml(result, titles, repoSlug), "utf8");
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
  `[cost-dashboard] total_usd=${usd(result.totals.totalCostUsd)} measured_usd=${usd(result.summary.measuredTotals.totalCostUsd)} predicted_records=${result.summary.predictedRecordCount} projects_done=${result.summary.completedProjectCount} issues_done=${result.summary.completedIssueCount}`,
);
console.log(`[cost-dashboard] html=${htmlPath}`);
console.log(`[cost-dashboard] csv=${csvPath}`);
console.log(`[cost-dashboard] json=${jsonPath}`);

if (!noOpen) {
  await openInBrowser(htmlPath);
}
EOF
