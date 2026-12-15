import { injectable } from "inversify";
import type {
  CostDashboardDailyActivityDto,
  CostDashboardIssueDto,
  CostDashboardResultDto,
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
    const addLines = sum?.totalAdditions.getValue() ?? 0;
    const delLines = sum?.totalDeletions.getValue() ?? 0;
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
      kpi("Project 達成数", `${compProj.toLocaleString("ja-JP")} 件`, {
        sub: `集計対象 ${result.projects.length.toLocaleString("ja-JP")} 件`,
      }),
      kpi("Issue 消化数", `${compIssue.toLocaleString("ja-JP")} 件`, {
        sub: `単体 ${result.standaloneIssues.length.toLocaleString("ja-JP")} 件`,
      }),
      kpi("プラス差分", `+${addLines.toLocaleString("ja-JP")} 行`, {
        cls: "pos",
      }),
      kpi("行数マイナス差分", `-${delLines.toLocaleString("ja-JP")} 行`, {
        cls: "neg",
      }),
      kpi("合計 (USD)", this.usd(t.totalCostUsd.getValue()), {
        id: "top-kpi-cost",
        sub: costSub,
      }),
      kpi("Project 平均", this.usd(result.projectAverageCostUsd.getValue())),
      kpi("Issue 平均", this.usd(result.issueAverageCostUsd.getValue())),
      kpi("総トークン", this.totalTokens(t).toLocaleString("ja-JP"), {
        id: "top-kpi-tokens",
      }),
      kpi(
        "キャッシュ読取率",
        `${(t.cacheReadRate.getValue() * 100).toFixed(1)}%`,
        { id: "top-kpi-rate" },
      ),
    ].join("");

    const basisToggle =
      predCnt > 0 || usedApi
        ? `<div class="tgrp" role="group" aria-label="データ基準"><button type="button" data-basis="est" class="tbtn on">推定補完込</button><button type="button" data-basis="log" class="tbtn">実測ログのみ</button></div>`
        : "";

    const embedded = this.safeJson({
      csv: this.renderCsv(result, titles),
      json: `${JSON.stringify(JSON.parse(this.renderJson(result)), null, 2)}\n`,
      dailyActivity: this.toPlainDailyActivity(result),
      kpiMeta: {
        estimated: {
          cost: t.totalCostUsd.getValue(),
          tokens: this.totalTokens(t),
          rate: t.cacheReadRate.getValue(),
        },
        measured: {
          cost: mt.totalCostUsd.getValue(),
          tokens: this.totalTokens(mt),
          rate: mt.cacheReadRate.getValue(),
        },
      },
    });
    return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>Cost Dashboard</title>
<style>${STYLE}</style></head><body>
<div class="topbar"><div class="title-grp"><h1>Cost Dashboard</h1><span id="period-badge" class="period-pill mono"><span class="period-lbl">集計期間</span>${this.esc(periodLabel)}</span></div><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${basisToggle}<section id="downloads" style="display:inline-flex;gap:4px"><button id="dl-csv" type="button">CSV ダウンロード</button><button id="dl-json" type="button">JSON ダウンロード</button></section></div></div>
<section id="kpis" class="kpis">${kpis}</section>
<section id="daily"><div class="cgrid"><div id="chart-act-cost" class="ccard"></div><div id="chart-act-tokens" class="ccard"></div><div id="chart-cache-hit" class="ccard"></div><div id="chart-pr-share" class="ccard"></div><div id="stages" class="ccard"></div><div id="chart-stage-leadtime" class="ccard"></div></div></section>
<div class="tgrid"><section id="projects" class="tcard"><h2><span>Project</span><span class="badge mono">${result.projects.length} 件</span></h2><div class="tscroll">${this.projectTable(result, titles, repoSlug)}</div></section><section id="issues" class="tcard"><h2><span>単体 Issue</span><span class="badge mono">${result.standaloneIssues.length} 件</span></h2><div class="tscroll">${this.issueTable(result.standaloneIssues, titles, repoSlug)}</div></section></div>
<script id="data" type="application/json">${embedded}</script>
<script>${SCRIPT}</script>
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
      }));
    }
    const src: readonly CostDashboardDailyActivityDto[] = result.dailyActivity;
    return src.map((a) => ({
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
      stageDecomposeUsd: a.stageDecomposeUsd?.getValue() ?? 0,
      stageSpecUsd: a.stageSpecUsd?.getValue() ?? 0,
      stageImplementUsd: a.stageImplementUsd?.getValue() ?? 0,
      stageReviewUsd: a.stageReviewUsd?.getValue() ?? 0,
      stageReviseUsd: a.stageReviseUsd?.getValue() ?? 0,
      stageOtherUsd: a.stageOtherUsd?.getValue() ?? 0,
      stageDecomposeSec: a.stageDecomposeSec?.getValue() ?? 0,
      stageSpecSec: a.stageSpecSec?.getValue() ?? 0,
      stageImplementSec: a.stageImplementSec?.getValue() ?? 0,
      stageReviewSec: a.stageReviewSec?.getValue() ?? 0,
      stageReviseSec: a.stageReviseSec?.getValue() ?? 0,
      stageOtherSec: a.stageOtherSec?.getValue() ?? 0,
      measuredCostUsd:
        a.measuredCostUsd?.getValue() ?? a.totalCostUsd.getValue(),
      measuredRunCount: a.measuredRunCount?.getValue() ?? a.runCount.getValue(),
      measuredUncachedTokens:
        a.measuredUncachedTokens?.getValue() ?? a.uncachedTokens.getValue(),
      measuredInputTokens:
        a.measuredInputTokens?.getValue() ?? a.inputTokens.getValue(),
      measuredOutputTokens:
        a.measuredOutputTokens?.getValue() ?? a.outputTokens.getValue(),
      measuredCachedTokens:
        a.measuredCachedTokens?.getValue() ?? a.cachedTokens.getValue(),
      measuredCacheReadInputTokens:
        a.measuredCacheReadInputTokens?.getValue() ??
        a.cacheReadInputTokens.getValue(),
      measuredCacheCreationInputTokens:
        a.measuredCacheCreationInputTokens?.getValue() ??
        a.cacheCreationInputTokens.getValue(),
      measuredStageDecomposeUsd:
        a.measuredStageDecomposeUsd?.getValue() ??
        a.stageDecomposeUsd?.getValue() ??
        0,
      measuredStageSpecUsd:
        a.measuredStageSpecUsd?.getValue() ?? a.stageSpecUsd?.getValue() ?? 0,
      measuredStageImplementUsd:
        a.measuredStageImplementUsd?.getValue() ??
        a.stageImplementUsd?.getValue() ??
        0,
      measuredStageReviewUsd:
        a.measuredStageReviewUsd?.getValue() ??
        a.stageReviewUsd?.getValue() ??
        0,
      measuredStageReviseUsd:
        a.measuredStageReviseUsd?.getValue() ??
        a.stageReviseUsd?.getValue() ??
        0,
      measuredStageOtherUsd:
        a.measuredStageOtherUsd?.getValue() ?? a.stageOtherUsd?.getValue() ?? 0,
      measuredStageDecomposeSec:
        a.measuredStageDecomposeSec?.getValue() ??
        a.stageDecomposeSec?.getValue() ??
        0,
      measuredStageSpecSec:
        a.measuredStageSpecSec?.getValue() ?? a.stageSpecSec?.getValue() ?? 0,
      measuredStageImplementSec:
        a.measuredStageImplementSec?.getValue() ??
        a.stageImplementSec?.getValue() ??
        0,
      measuredStageReviewSec:
        a.measuredStageReviewSec?.getValue() ??
        a.stageReviewSec?.getValue() ??
        0,
      measuredStageReviseSec:
        a.measuredStageReviseSec?.getValue() ??
        a.stageReviseSec?.getValue() ??
        0,
      measuredStageOtherSec:
        a.measuredStageOtherSec?.getValue() ?? a.stageOtherSec?.getValue() ?? 0,
    }));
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
        const pAdd = p.additions?.getValue() ?? 0;
        const pDel = p.deletions?.getValue() ?? 0;
        const pLines = p.changedLines?.getValue() ?? pAdd + pDel;
        const pCommits = p.commitCount?.getValue() ?? 0;
        const sum = p.issues.reduce(
          (a, i) => {
            const iAdd = i.additions?.getValue() ?? 0;
            const iDel = i.deletions?.getValue() ?? 0;
            const iLines = i.changedLines?.getValue() ?? iAdd + iDel;
            return {
              cost: a.cost + i.totals.totalCostUsd.getValue(),
              add: a.add + iAdd,
              del: a.del + iDel,
              lines: a.lines + iLines,
              commits: a.commits + (i.commitCount?.getValue() ?? 0),
              runs: a.runs + i.totals.runCount.getValue(),
              turns: a.turns + i.totals.numTurns.getValue(),
              tokens: a.tokens + this.totalTokens(i.totals),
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
          cost: Math.max(0, p.totals.totalCostUsd.getValue() - sum.cost),
          add: Math.max(0, pAdd - sum.add),
          del: Math.max(0, pDel - sum.del),
          lines: Math.max(0, pLines - sum.lines),
          commits: Math.max(0, pCommits - sum.commits),
          runs: Math.max(0, p.totals.runCount.getValue() - sum.runs),
          turns: Math.max(0, p.totals.numTurns.getValue() - sum.turns),
          tokens: Math.max(0, this.totalTokens(p.totals) - sum.tokens),
        };
        const plainProj = `#${n}${titles?.get(n) !== undefined ? ` ${titles.get(n)}` : ""}`;
        const child = (labelHtml: string, c: typeof own) =>
          `<tr class="c" data-parent="${n}" hidden><td>${labelHtml}</td>${this.cells(c.cost, c.lines, c.add, c.del, c.commits, c.runs, c.turns, c.tokens)}</tr>`;
        return [
          `<tr class="p" data-id="${n}"><td data-v="${this.esc(plainProj)}">▶ ${this.issueRefHtml(n, repoSlug, true)}${this.titleSuffix(n, titles)}</td>${this.cells(p.totals.totalCostUsd.getValue(), pLines, pAdd, pDel, pCommits, p.totals.runCount.getValue(), p.totals.numTurns.getValue(), this.totalTokens(p.totals), true)}</tr>`,
          child("親自身・統合 PR", own),
          ...p.issues.map((i) => {
            const cn = i.issueNumber.getValue();
            const cAdd = i.additions?.getValue() ?? 0;
            const cDel = i.deletions?.getValue() ?? 0;
            const cLines = i.changedLines?.getValue() ?? cAdd + cDel;
            return child(
              `子 ${this.issueRefHtml(cn, repoSlug)}${this.titleSuffix(cn, titles)}`,
              {
                cost: i.totals.totalCostUsd.getValue(),
                add: cAdd,
                del: cDel,
                lines: cLines,
                commits: i.commitCount?.getValue() ?? 0,
                runs: i.totals.runCount.getValue(),
                turns: i.totals.numTurns.getValue(),
                tokens: this.totalTokens(i.totals),
              },
            );
          }),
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
        const iAdd = i.additions?.getValue() ?? 0;
        const iDel = i.deletions?.getValue() ?? 0;
        const iLines = i.changedLines?.getValue() ?? iAdd + iDel;
        const iCommits = i.commitCount?.getValue() ?? 0;
        const plainLabel = `#${n}${titles?.get(n) !== undefined ? ` ${titles.get(n)}` : ""}`;
        const htmlLabel = `${this.issueRefHtml(n, repoSlug)}${this.titleSuffix(n, titles)}`;
        return `<tr><td data-v="${this.esc(plainLabel)}">${htmlLabel}</td>${this.cells(i.totals.totalCostUsd.getValue(), iLines, iAdd, iDel, iCommits, i.totals.runCount.getValue(), i.totals.numTurns.getValue(), this.totalTokens(i.totals), true)}</tr>`;
      })
      .join("");
    return `<table id="issue-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
  }

  private head(cols: string[], sortable = true): string {
    return `<tr>${cols.map((c) => `<th${sortable ? ' class="s"' : ""}>${this.esc(c)}</th>`).join("")}</tr>`;
  }

  private diffHtml(lines: number, add: number, del: number): string {
    if (lines === 0 && add === 0 && del === 0) return "0";
    return `${lines.toLocaleString("ja-JP")}<span class="diff-sub">(<span class="pos">+${add.toLocaleString("ja-JP")}</span>/<span class="neg">-${del.toLocaleString("ja-JP")}</span>)</span>`;
  }

  private cells(
    cost: number,
    lines: number,
    add: number,
    del: number,
    commits: number,
    runs: number,
    turns: number,
    tokens: number,
    sortable = false,
  ): string {
    const td = (shown: string, v: number) =>
      `<td${sortable ? ` data-v="${v}"` : ""}>${shown}</td>`;
    return [
      td(this.usd(cost), cost),
      td(this.diffHtml(lines, add, del), lines),
      td(String(commits), commits),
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
