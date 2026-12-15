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
# Collects [claude-usage] lines from completed GitHub Actions workflow runs and
# Pull Request / commit activity via `gh api`, caches extracted records under
# `.cache/toheros-cost/`, resolves Issue titles and Sub-issues parent relations
# via GraphQL, and generates a standalone HTML dashboard (`cost-dashboard.html`)
# plus CSV / JSON.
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
const STYLE = `:root{--fg:#111827;--muted:#64748b;--card:#f8fafc;--border:#e2e8f0;--c-lines:#2563eb;--c-prs:#10b981;--c-commits:#8b5cf6;--c-cost:#d97706;--c-uncached:#e11d48;--c-cached:#0891b2;--c-ai-only:#2563eb;--c-ai-rev:#10b981;--c-both:#f59e0b;--c-human:#64748b}
body{font-family:system-ui,-apple-system,sans-serif;margin:24px;color:var(--fg);background:#fff}
.kpis{display:flex;flex-wrap:wrap;gap:12px}.kpi{border:1px solid var(--border);border-radius:8px;padding:10px 16px;min-width:140px;background:var(--card)}
.kpi b{display:block;font-size:20px}table{border-collapse:collapse;margin:8px 0 24px;width:100%}
th,td{border-bottom:1px solid var(--border);padding:6px 8px;text-align:right}th:first-child,td:first-child,td.t{text-align:left}
th.s{cursor:pointer}tr.p{cursor:pointer;background:#f4f6fb}tr.c td:first-child{padding-left:28px}
.bar{display:flex;height:18px;border-radius:4px;overflow:hidden}.sw{display:inline-block;width:10px;height:10px;margin:0 4px 0 12px}
button{margin-right:8px}[hidden]{display:none}
.cgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(500px,1fr));gap:16px;margin:12px 0 24px}
.ccard{border:1px solid var(--border);border-radius:10px;padding:12px 14px;background:#fff;min-width:0}
.chead{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding-bottom:8px;border-bottom:1px solid var(--border);font-size:12px}
.ctitle{font-weight:600;font-size:13px;color:var(--fg);margin-right:6px}
.tgrp{display:inline-flex;border:1px solid var(--border);background:var(--card);border-radius:6px;padding:2px;gap:2px}
.tbtn{border:0;background:transparent;padding:2px 8px;border-radius:4px;font-size:12px;cursor:pointer;color:var(--muted);margin:0}
.tbtn.on{background:#1e293b;color:#fff;font-weight:500}
.cleg{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.lbtn{border:0;background:transparent;padding:0;margin:0;display:inline-flex;align-items:center;gap:4px;font-size:12px;cursor:pointer;color:var(--fg)}
.lbtn.off{opacity:.42;text-decoration:line-through;color:var(--muted)}
.ckpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;padding:8px 0;border-bottom:1px solid var(--border);font-size:12px}
@media(max-width:640px){.cgrid{grid-template-columns:1fr}.ckpis{grid-template-columns:repeat(2,minmax(0,1fr))}}
.ckpi-lbl{display:flex;align-items:center;justify-content:space-between;gap:4px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ckpi-val{font-size:14px;font-weight:600;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ckpi-sub{font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
.badge{font-size:11px;padding:1px 6px;border-radius:4px;background:var(--card);border:1px solid var(--border);color:var(--fg);flex-shrink:0}
.cwrap{width:100%;min-width:0;position:relative;padding-top:6px}`;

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

var raw=Array.isArray(d.dailyActivity)?d.dailyActivity:[];
function fmtInt(n){return Math.round(n).toLocaleString("ja-JP");}
function fmtShort(n){
  if(n===0)return "0";
  if(n>=1e6)return (n/1e6).toFixed(n%1e6===0?0:1)+"M";
  if(n>=1e3)return (n/1e3).toFixed(n%1e3===0?0:1)+"k";
  return String(Math.round(n));
}
function niceCeil(maxV,isFloat){
  if(!(maxV>0))return isFloat?4:4;
  var stepRaw=maxV/4,mag=Math.pow(10,Math.floor(Math.log10(stepRaw))),norm=stepRaw/mag;
  var mult=norm<=1?1:norm<=1.5?1.5:norm<=2?2:norm<=2.5?2.5:norm<=5?5:10;
  var step=mult*mag;
  if(!isFloat&&step<1)step=1;
  return step*4;
}
function swatchHtml(shape,color,on){
  var op=on?1:0.3;
  if(shape==="diamond")return '<span style="display:inline-block;width:8px;height:8px;transform:rotate(45deg);background:'+color+';opacity:'+op+'"></span>';
  if(shape==="circle")return '<span style="display:inline-block;width:8px;height:8px;border-radius:999px;background:'+color+';opacity:'+op+'"></span>';
  return '<span style="display:inline-block;width:10px;height:8px;border-radius:2px;background:'+color+';opacity:'+(on?(shape==="bar"?0.72:1):0.3)+'"></span>';
}

function mountActivityChart(cfg){
  var root=document.getElementById(cfg.id);
  if(!root)return;
  var st={mode:"daily",active:null,pinned:null,vis:{lines:true,prs:true,commits:true,metric:true}};
  var series=[
    {key:"lines",label:"変更行数",color:"var(--c-lines)",shape:"bar"},
    {key:"prs",label:"PR数",color:"var(--c-prs)",shape:"circle"},
    {key:"commits",label:"コミット数",color:"var(--c-commits)",shape:"square"},
    {key:"metric",label:cfg.metricLabel,color:cfg.metricColor,shape:"diamond"}
  ];
  root.innerHTML='<div class="chead"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="ctitle">'+cfg.title+'</span><div class="tgrp"><button type="button" data-m="daily" class="tbtn on">日次</button><button type="button" data-m="cum" class="tbtn">累計</button></div></div><div class="cleg"></div></div>'
    +'<div class="ckpis">'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("bar","var(--c-lines)",true)+' コード変更行数</span></div><div class="ckpi-val mono" data-k="lines">—</div><div class="ckpi-sub mono" data-k="lines-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("circle","var(--c-prs)",true)+' PR作成数</span></div><div class="ckpi-val mono" data-k="prs">—</div><div class="ckpi-sub mono" data-k="prs-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("square","var(--c-commits)",true)+' コミット数</span></div><div class="ckpi-val mono" data-k="commits">—</div><div class="ckpi-sub mono" data-k="commits-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("diamond",cfg.metricColor,true)+' '+cfg.metricLabel+'</span><span class="badge mono" data-k="badge">全期間計</span></div><div class="ckpi-val mono" data-k="metric">—</div><div class="ckpi-sub mono" data-k="metric-sub">—</div></div>'
    +'</div><div class="cwrap"></div>';

  var legEl=root.querySelector(".cleg"),wrap=root.querySelector(".cwrap");
  root.querySelectorAll("button[data-m]").forEach(function(b){
    b.onclick=function(){st.mode=b.getAttribute("data-m");draw();};
  });

  function buildRows(){
    var c={prs:0,prsLeaf:0,prsProj:0,commits:0,add:0,del:0,lines:0,cost:0,runs:0,uncached:0,inp:0,out:0,cached:0,cread:0,ccreate:0};
    return raw.map(function(r){
      c.prs+=r.pullRequestCount;c.prsLeaf+=r.leafPullRequestCount;c.prsProj+=r.projectPullRequestCount;
      c.commits+=r.commitCount;c.add+=r.additions;c.del+=r.deletions;c.lines+=r.changedLines;
      c.cost+=r.totalCostUsd;c.runs+=r.runCount;
      c.uncached+=r.uncachedTokens;c.inp+=r.inputTokens;c.out+=r.outputTokens;
      c.cached+=r.cachedTokens;c.cread+=r.cacheReadInputTokens;c.ccreate+=r.cacheCreationInputTokens;
      var src=st.mode==="daily"?{
        prs:r.pullRequestCount,prsLeaf:r.leafPullRequestCount,prsProj:r.projectPullRequestCount,
        commits:r.commitCount,add:r.additions,del:r.deletions,lines:r.changedLines,
        cost:r.totalCostUsd,runs:r.runCount,uncached:r.uncachedTokens,inp:r.inputTokens,out:r.outputTokens,
        cached:r.cachedTokens,cread:r.cacheReadInputTokens,ccreate:r.cacheCreationInputTokens
      }:{...c};
      return {...src,date:r.date.slice(5).replace("-","/"),fullDate:r.date,metric:cfg.getVal(src)};
    });
  }

  function totalsRow(){
    var c={prs:0,prsLeaf:0,prsProj:0,commits:0,add:0,del:0,lines:0,cost:0,runs:0,uncached:0,inp:0,out:0,cached:0,cread:0,ccreate:0};
    raw.forEach(function(r){
      c.prs+=r.pullRequestCount;c.prsLeaf+=r.leafPullRequestCount;c.prsProj+=r.projectPullRequestCount;
      c.commits+=r.commitCount;c.add+=r.additions;c.del+=r.deletions;c.lines+=r.changedLines;
      c.cost+=r.totalCostUsd;c.runs+=r.runCount;
      c.uncached+=r.uncachedTokens;c.inp+=r.inputTokens;c.out+=r.outputTokens;
      c.cached+=r.cachedTokens;c.cread+=r.cacheReadInputTokens;c.ccreate+=r.cacheCreationInputTokens;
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
    root.querySelector('[data-k="lines"]').textContent=fmtInt(cur.lines)+" 行";
    root.querySelector('[data-k="lines-sub"]').textContent="+"+fmtInt(cur.add)+" / -"+fmtInt(cur.del);
    root.querySelector('[data-k="prs"]').textContent=fmtInt(cur.prs)+" 件";
    root.querySelector('[data-k="prs-sub"]').textContent="実装 "+fmtInt(cur.prsLeaf)+" · 統合 "+fmtInt(cur.prsProj);
    root.querySelector('[data-k="commits"]').textContent=fmtInt(cur.commits)+" 件";
    root.querySelector('[data-k="commits-sub"]').textContent="重複排除SHA計";
    root.querySelector('[data-k="metric"]').textContent=cfg.fmtKpi(cur.metric);
    root.querySelector('[data-k="metric-sub"]').textContent=cfg.fmtSub(cur);

    var W=Math.max(300,Math.floor(wrap.clientWidth||540)),compact=W<460,H=232;
    var padL=compact?40:48,padR=compact?68:92,padT=16,padB=28,plotW=Math.max(100,W-padL-padR),plotH=H-padT-padB;
    if(rows.length===0){
      wrap.innerHTML='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'"><text x="'+(W/2)+'" y="'+(H/2)+'" text-anchor="middle" font-size="12" fill="var(--muted)">対象期間のデータがありません</text></svg>';
      return;
    }
    var maxLines=niceCeil(Math.max.apply(null,rows.map(function(r){return r.lines;})),false);
    var maxCount=niceCeil(Math.max.apply(null,rows.map(function(r){return Math.max(r.prs,r.commits);})),false);
    var maxMetric=niceCeil(Math.max.apply(null,rows.map(function(r){return r.metric;})),cfg.isFloat);
    var n=rows.length,stepX=plotW/n;
    var xAt=function(i){return padL+stepX*(i+0.5);};
    var yOf=function(v,m){return padT+plotH*(1-Math.min(v,m)/m);};

    var svg='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" style="display:block;overflow:visible">';
    svg+='<text x="'+(padL-4)+'" y="'+(padT-4)+'" text-anchor="end" font-size="11" fill="var(--c-lines)">行</text>';
    svg+='<text x="'+(W-padR+6)+'" y="'+(padT-4)+'" text-anchor="start" font-size="11" fill="var(--muted)">'+(compact?"件 / "+cfg.unitShort:"件数 · "+cfg.unitLabel)+'</text>';
    for(var s=0;s<=4;s++){
      var frac=s/4,y=(padT+plotH*(1-frac)).toFixed(1);
      var lStr=fmtShort(maxLines*frac),cVal=Math.round(maxCount*frac),mStr=cfg.fmtAxis(maxMetric*frac);
      var rStr=compact?(cVal+"/"+mStr):(cVal+"件 · "+mStr);
      svg+='<line x1="'+padL+'" y1="'+y+'" x2="'+(W-padR)+'" y2="'+y+'" stroke="var(--border)" stroke-width="1"'+(s===0?"":' stroke-dasharray="3,3"')+'/>';
      svg+='<text x="'+(padL-6)+'" y="'+(+y+4)+'" text-anchor="end" font-size="11" fill="var(--muted)" class="mono">'+lStr+'</text>';
      svg+='<text x="'+(W-padR+6)+'" y="'+(+y+4)+'" text-anchor="start" font-size="11" fill="var(--muted)" class="mono">'+rStr+'</text>';
    }
    if(idx!==null&&rows[idx]){
      svg+='<rect x="'+(padL+stepX*idx).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+plotH+'" fill="#0f172a" fill-opacity="0.05" rx="3"/>';
    }
    if(st.vis.lines){
      var barW=Math.max(6,Math.min(26,stepX*0.56));
      rows.forEach(function(r,i){
        if(r.lines<=0)return;
        var x=xAt(i)-barW/2,yy=yOf(r.lines,maxLines),hh=Math.max(2,padT+plotH-yy),hi=idx===i;
        svg+='<rect x="'+x.toFixed(1)+'" y="'+yy.toFixed(1)+'" width="'+barW.toFixed(1)+'" height="'+hh.toFixed(1)+'" rx="2" fill="var(--c-lines)" fill-opacity="'+(hi?0.48:0.25)+'" stroke="var(--c-lines)" stroke-width="'+(hi?1.6:1)+'"/>';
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
    if(st.vis.metric){
      var p3=rows.map(function(r,i){return [xAt(i),yOf(r.metric,maxMetric)];});
      svg+=poly(p3,cfg.metricColor,2.4);
      p3.forEach(function(p,i){var sz=idx===i?8:5.6;svg+='<rect x="'+(p[0]-sz/2).toFixed(1)+'" y="'+(p[1]-sz/2).toFixed(1)+'" width="'+sz+'" height="'+sz+'" transform="rotate(45 '+p[0].toFixed(1)+' '+p[1].toFixed(1)+')" fill="'+cfg.metricColor+'" stroke="#fff" stroke-width="1.1"/>';});
    }
    var stride=Math.max(1,Math.ceil(n/(compact?6:12)));
    rows.forEach(function(r,i){
      var hi=idx===i;
      if(i%stride!==0&&!hi&&i!==n-1)return;
      svg+='<text x="'+xAt(i).toFixed(1)+'" y="'+(H-7)+'" text-anchor="middle" font-size="11" font-weight="'+(hi?"600":"400")+'" fill="'+(hi?"var(--fg)":"var(--muted)")+'" class="mono">'+r.date+'</text>';
    });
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
  if(typeof ResizeObserver!=="undefined"){
    var lw=0;new ResizeObserver(function(es){var w=Math.floor(es[0]&&es[0].contentRect.width||0);if(w>0&&Math.abs(w-lw)>2){lw=w;draw();}}).observe(wrap);
  }
  draw();
}

function mountPrShareChart(id){
  var root=document.getElementById(id);
  if(!root)return;
  var cats=[
    {key:"prAiOnlyCount",label:"AIのみで完了",color:"var(--c-ai-only)"},
    {key:"prAiDevHumanReviewCount",label:"AI開発・人間レビュー",color:"var(--c-ai-rev)"},
    {key:"prAiAndHumanDevCount",label:"AIと人間が開発",color:"var(--c-both)"},
    {key:"prHumanOnlyCount",label:"人間が開発",color:"var(--c-human)"}
  ];
  var st={unit:"pct",active:null,pinned:null,vis:{prAiOnlyCount:true,prAiDevHumanReviewCount:true,prAiAndHumanDevCount:true,prHumanOnlyCount:true}};
  root.innerHTML='<div class="chead"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="ctitle">日次 PR 開発内訳割合（100% 積み上げ）</span><div class="tgrp"><button type="button" data-u="pct" class="tbtn on">割合 (100%)</button><button type="button" data-u="cnt" class="tbtn">件数</button></div></div><div class="cleg"></div></div>'
    +'<div class="ckpis">'+cats.map(function(c,ci){
      return '<div><div class="ckpi-lbl"><span>'+swatchHtml("bar",c.color,true)+' '+c.label+'</span>'+(ci===3?'<span class="badge mono" data-k="badge">全期間計</span>':'')+'</div><div class="ckpi-val mono" data-k="v-'+c.key+'">—</div><div class="ckpi-sub mono" data-k="s-'+c.key+'">—</div></div>';
    }).join("")+'</div><div class="cwrap"></div>';

  var legEl=root.querySelector(".cleg"),wrap=root.querySelector(".cwrap");
  root.querySelectorAll("button[data-u]").forEach(function(b){
    b.onclick=function(){st.unit=b.getAttribute("data-u");draw();};
  });

  function sumRow(list){
    var acc={prAiOnlyCount:0,prAiDevHumanReviewCount:0,prAiAndHumanDevCount:0,prHumanOnlyCount:0};
    list.forEach(function(r){cats.forEach(function(c){acc[c.key]+=r[c.key]||0;});});
    return acc;
  }

  function draw(){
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
    var cur=idx!==null&&raw[idx]?raw[idx]:sumRow(raw);
    var visTotal=cats.reduce(function(a,c){return a+(st.vis[c.key]?(cur[c.key]||0):0);},0);
    var badge=idx!==null&&raw[idx]?raw[idx].date.slice(5).replace("-","/"):"全期間計";
    root.querySelector('[data-k="badge"]').textContent=badge+" ("+fmtInt(visTotal)+"件)";
    cats.forEach(function(c){
      var v=st.vis[c.key]?(cur[c.key]||0):0;
      var pct=visTotal>0?((v/visTotal)*100).toFixed(1)+"%":"0.0%";
      root.querySelector('[data-k="v-'+c.key+'"]').textContent=pct;
      root.querySelector('[data-k="s-'+c.key+'"]').textContent=fmtInt(v)+" / "+fmtInt(visTotal)+" 件";
    });

    var W=Math.max(300,Math.floor(wrap.clientWidth||540)),compact=W<460,H=232;
    var padL=compact?40:48,padR=16,padT=16,padB=28,plotW=Math.max(100,W-padL-padR),plotH=H-padT-padB;
    if(raw.length===0){
      wrap.innerHTML='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'"><text x="'+(W/2)+'" y="'+(H/2)+'" text-anchor="middle" font-size="12" fill="var(--muted)">対象期間の PR データがありません</text></svg>';
      return;
    }
    var dayTotals=raw.map(function(r){return cats.reduce(function(a,c){return a+(st.vis[c.key]?(r[c.key]||0):0);},0);});
    var maxCnt=niceCeil(Math.max.apply(null,dayTotals),false);
    var n=raw.length,stepX=plotW/n,barW=Math.max(6,Math.min(28,stepX*0.62));
    var svg='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" style="display:block;overflow:visible">';
    svg+='<text x="'+(padL-4)+'" y="'+(padT-4)+'" text-anchor="end" font-size="11" fill="var(--muted)">'+(st.unit==="pct"?"割合":"件")+'</text>';
    for(var s=0;s<=4;s++){
      var frac=s/4,y=(padT+plotH*(1-frac)).toFixed(1);
      var lbl=st.unit==="pct"?Math.round(frac*100)+"%":String(Math.round(maxCnt*frac));
      svg+='<line x1="'+padL+'" y1="'+y+'" x2="'+(W-padR)+'" y2="'+y+'" stroke="var(--border)" stroke-width="1"'+(s===0?"":' stroke-dasharray="3,3"')+'/>';
      svg+='<text x="'+(padL-6)+'" y="'+(+y+4)+'" text-anchor="end" font-size="11" fill="var(--muted)" class="mono">'+lbl+'</text>';
    }
    if(idx!==null&&raw[idx]){
      svg+='<rect x="'+(padL+stepX*idx).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+plotH+'" fill="#0f172a" fill-opacity="0.05" rx="3"/>';
    }
    raw.forEach(function(r,i){
      var dt=dayTotals[i],cx=padL+stepX*(i+0.5)-barW/2;
      if(dt<=0){
        svg+='<line x1="'+cx.toFixed(1)+'" y1="'+(padT+plotH)+'" x2="'+(cx+barW).toFixed(1)+'" y2="'+(padT+plotH)+'" stroke="var(--border)" stroke-width="2"/>';
        return;
      }
      var denom=st.unit==="pct"?dt:maxCnt,yCursor=padT+plotH;
      cats.forEach(function(c){
        if(!st.vis[c.key])return;
        var v=r[c.key]||0;
        if(v<=0)return;
        var segH=(v/denom)*plotH;
        yCursor-=segH;
        svg+='<rect x="'+cx.toFixed(1)+'" y="'+yCursor.toFixed(1)+'" width="'+barW.toFixed(1)+'" height="'+Math.max(1,segH).toFixed(1)+'" fill="'+c.color+'" fill-opacity="'+(idx===i?0.95:0.82)+'"/>';
      });
    });
    var stride=Math.max(1,Math.ceil(n/(compact?6:12)));
    raw.forEach(function(r,i){
      var hi=idx===i;
      if(i%stride!==0&&!hi&&i!==n-1)return;
      var dLbl=r.date.slice(5).replace("-","/");
      svg+='<text x="'+(padL+stepX*(i+0.5)).toFixed(1)+'" y="'+(H-7)+'" text-anchor="middle" font-size="11" font-weight="'+(hi?"600":"400")+'" fill="'+(hi?"var(--fg)":"var(--muted)")+'" class="mono">'+dLbl+'</text>';
    });
    raw.forEach(function(_,i){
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
  unitShort:"$",
  isFloat:true,
  getVal:function(r){return r.cost;},
  fmtAxis:function(v){return Number.isInteger(v)?"$"+v:"$"+v.toFixed(v<1?2:1);},
  fmtKpi:function(v){return "$"+v.toFixed(2);},
  fmtSub:function(r){return fmtInt(r.runs)+" 実行";}
});
mountActivityChart({
  id:"chart-act-uncached",
  title:"日次アクティビティ × キャッシュなしトークン消費",
  metricLabel:"キャッシュなし",
  metricColor:"var(--c-uncached)",
  unitLabel:"非キャッシュTok",
  unitShort:"tok",
  isFloat:false,
  getVal:function(r){return r.uncached;},
  fmtAxis:function(v){return fmtShort(v);},
  fmtKpi:function(v){return fmtInt(v)+" tok";},
  fmtSub:function(r){return "In "+fmtShort(r.inp)+" · Out "+fmtShort(r.out);}
});
mountActivityChart({
  id:"chart-act-cached",
  title:"日次アクティビティ × キャッシュありトークン消費",
  metricLabel:"キャッシュあり",
  metricColor:"var(--c-cached)",
  unitLabel:"キャッシュTok",
  unitShort:"tok",
  isFloat:false,
  getVal:function(r){return r.cached;},
  fmtAxis:function(v){return fmtShort(v);},
  fmtKpi:function(v){return fmtInt(v)+" tok";},
  fmtSub:function(r){var d=r.inp+r.cread+r.ccreate;var rt=d>0?((r.cread/d)*100).toFixed(1)+"%":"0.0%";return "読取 "+fmtShort(r.cread)+" · 生成 "+fmtShort(r.ccreate)+" ("+rt+")";}
});
mountPrShareChart("chart-pr-share");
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

function aggregate({ runs, relations, branchPatterns, filter, pullRequests }) {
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
  const newDayAct = () => ({
    cost: 0,
    runs: new Set(),
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheCreate: 0,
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
  const actMap = new Map();
  const getAct = (d) => {
    const cur = actMap.get(d) ?? newDayAct();
    actMap.set(d, cur);
    return cur;
  };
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
    const date = runDate(run.createdAt);
    if (date === null) continue;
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
      const da = getAct(date);
      da.cost += cost;
      da.runs.add(run.runId);
      da.input += rec.inputTokens ?? 0;
      da.output += rec.outputTokens ?? 0;
      da.cacheRead += rec.cacheReadInputTokens ?? 0;
      da.cacheCreate += rec.cacheCreationInputTokens ?? 0;
    }
  }

  const seenCommits = new Set();
  for (const pr of pullRequests ?? []) {
    const prDate = runDate(pr.createdAt);
    if (prDate === null) continue;
    if (isLifecycle) {
      const prTarget = resolveTarget(
        { issueNumber: pr.linkedIssueNumber },
        pr.headBranch,
      );
      if (!prTarget) continue;
      if (fProject !== undefined && prTarget.project !== fProject) continue;
      if (fIssue !== undefined && prTarget.issue !== fIssue) continue;
    }
    const prInRange =
      isLifecycle || ((!fFrom || prDate >= fFrom) && (!fTo || prDate <= fTo));
    if (prInRange) {
      const da = getAct(prDate);
      const isProj =
        patternToRegex(branchPatterns.projectBase, "\\d+").test(
          pr.headBranch,
        ) || /^feature\/tag-/.test(pr.headBranch);
      da.prs += 1;
      if (isProj) {
        da.prsProj += 1;
      } else {
        da.prsLeaf += 1;
        da.additions += pr.additions ?? 0;
        da.deletions += pr.deletions ?? 0;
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
      if (oid && seenCommits.has(oid)) continue;
      if (oid) seenCommits.add(oid);
      const cDate = runDate(c.committedAt) ?? prDate;
      if (!isLifecycle) {
        if (fFrom && cDate < fFrom) continue;
        if (fTo && cDate > fTo) continue;
      }
      getAct(cDate).commits += 1;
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
  const dailyActivity = dates.map((d) => {
    const a = actMap.get(d) ?? newDayAct();
    return {
      date: d,
      totalCostUsd: a.cost,
      runCount: a.runs.size,
      uncachedTokens: a.input + a.output,
      inputTokens: a.input,
      outputTokens: a.output,
      cachedTokens: a.cacheRead + a.cacheCreate,
      cacheReadInputTokens: a.cacheRead,
      cacheCreationInputTokens: a.cacheCreate,
      pullRequestCount: a.prs,
      leafPullRequestCount: a.prsLeaf,
      projectPullRequestCount: a.prsProj,
      commitCount: a.commits,
      additions: a.additions,
      deletions: a.deletions,
      changedLines: a.additions + a.deletions,
      prAiOnlyCount: a.prAiOnly,
      prAiDevHumanReviewCount: a.prAiDevHumanReview,
      prAiAndHumanDevCount: a.prAiAndHumanDev,
      prHumanOnlyCount: a.prHumanOnly,
    };
  });

  return {
    totals: toTotals(total),
    stages: toStageCosts(stages),
    daily,
    projects: projectDtos,
    standaloneIssues: standalone,
    projectAverageCostUsd: avg(projectDtos),
    issueAverageCostUsd: avg(allIssues),
    dailyActivity,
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
    dailyActivity: result.dailyActivity ?? [],
  });
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>Cost Dashboard</title>
<style>${STYLE}</style></head><body>
<h1>Cost Dashboard</h1>
<section id="kpis" class="kpis">${kpis}</section>
<section id="daily-analytics"><h2>日次アクティビティ・トークン消費・PR開発割合</h2><div class="cgrid"><div id="chart-act-cost" class="ccard"></div><div id="chart-act-uncached" class="ccard"></div><div id="chart-act-cached" class="ccard"></div><div id="chart-pr-share" class="ccard"></div></div></section>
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
  const canIncremental =
    cachedPrs.size > 0 &&
    typeof repoMeta.coveredFrom === "string" &&
    repoMeta.coveredFrom <= minDate &&
    typeof repoMeta.maxUpdatedAt === "string";

  const orderField = canIncremental ? "UPDATED_AT" : "CREATED_AT";
  let cursor = null;
  let dirty = false;
  let newestUpdatedAt = repoMeta.maxUpdatedAt || "";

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
      const prevCovered = repoMeta.coveredFrom;
      allMeta[repoSlug] = {
        coveredFrom:
          prevCovered && prevCovered < minDate ? prevCovered : minDate,
        maxUpdatedAt: newestUpdatedAt,
      };
      writeFileSync(metaPath, `${JSON.stringify(allMeta, null, 2)}\n`, "utf8");
    }
  } catch {
    // Gracefully proceed with cached PRs (or empty list in minimal mocks without pullRequests)
  }
  return [...cachedPrs.values()];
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
const pullsFile = join(cacheDir, "pulls.jsonl");
const pullsMetaFile = join(cacheDir, "pulls-meta.json");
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

const [remoteRuns, pullRequests] = await Promise.all([
  listCandidateRuns(windows),
  syncPullRequests(pullsFile, pullsMetaFile, fetchStart, aiLabel),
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

const parsedRuns = [];
const candidateIssues = new Set();
if (projectOpt !== undefined) candidateIssues.add(projectOpt);
if (issueOpt !== undefined) candidateIssues.add(issueOpt);

for (const entry of cachedRuns.values()) {
  const records = (entry.lines ?? [])
    .map((l) => parseClaudeUsageLine(l))
    .filter(Boolean);
  if (records.length === 0) continue;
  const d = runDate(entry.createdAt);
  if (d !== null && !lifecycle) {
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

for (const pr of pullRequests) {
  const prIssue = extractIssueFromBranch(pr.headBranch, [
    branchPatterns.projectBase,
    branchPatterns.issue,
    branchPatterns.childIssue,
  ]);
  if (prIssue) candidateIssues.add(prIssue);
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
  pullRequests,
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
