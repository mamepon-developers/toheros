export const COST_DASHBOARD_STYLE = `:root{--fg:#111827;--muted:#64748b;--card:#f8fafc;--border:#e2e8f0;--c-lines:#dc2626;--c-prs:#10b981;--c-commits:#8b5cf6;--c-cost:#d97706;--c-uncached:#2563eb;--c-cached:#0891b2;--c-hit:#0d9488;--c-ai-only:#2563eb;--c-ai-rev:#10b981;--c-both:#f59e0b;--c-human:#64748b;--c-st-dec:#2a6fdb;--c-st-spec:#e08a1e;--c-st-impl:#2f9e6f;--c-st-rev:#9b59b6;--c-st-revis:#d64550;--c-st-oth:#7f8c8d}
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

export const COST_DASHBOARD_SCRIPT = `(function(){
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
var SUM_KEYS=["prs","prsLeaf","prsProj","commits","add","del","lines","cost","runs","uncached","inp","out","cached","cread","ccreate"];

function fmtInt(n){return Math.round(n).toLocaleString("ja-JP");}
function fmtUsdAxis(v){return Number.isInteger(v)?"$"+v:"$"+v.toFixed(v<1?2:1);}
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
function drawLineSeries(pts,shape,color,width,activeIdx){
  var dStr=pts.map(function(p,i){return (i===0?"M":"L")+p[0].toFixed(1)+","+p[1].toFixed(1);}).join(" ");
  var out='<path d="'+dStr+'" fill="none" stroke="'+color+'" stroke-width="'+width+'" stroke-linecap="round" stroke-linejoin="round"/>';
  pts.forEach(function(p,i){
    var hi=activeIdx===i;
    if(shape==="circle"){
      out+='<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="'+(hi?4.6:3.1)+'" fill="'+color+'" stroke="#fff" stroke-width="1.2"/>';
    }else if(shape==="diamond"){
      var ds=hi?8:5.6;
      out+='<rect x="'+(p[0]-ds/2).toFixed(1)+'" y="'+(p[1]-ds/2).toFixed(1)+'" width="'+ds+'" height="'+ds+'" transform="rotate(45 '+p[0].toFixed(1)+' '+p[1].toFixed(1)+')" fill="'+color+'" stroke="#fff" stroke-width="1.1"/>';
    }else{
      var ss=hi?7.6:5.4;
      out+='<rect x="'+(p[0]-ss/2).toFixed(1)+'" y="'+(p[1]-ss/2).toFixed(1)+'" width="'+ss+'" height="'+ss+'" rx="1" fill="'+color+'" stroke="#fff" stroke-width="1.1"/>';
    }
  });
  return out;
}
function emptySvg(W,H){
  return '<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'"><text x="'+(W/2)+'" y="'+(H/2)+'" text-anchor="middle" font-size="12" fill="var(--muted)">対象期間のデータがありません</text></svg>';
}
function syncHeaderControls(root,legEl,modeAttr,curMode,series,vis,draw){
  root.querySelectorAll("button["+modeAttr+"]").forEach(function(b){
    b.className="tbtn"+(b.getAttribute(modeAttr)===curMode?" on":"");
  });
  legEl.innerHTML=series.map(function(s){
    var on=vis[s.key];
    return '<button type="button" data-s="'+s.key+'" class="lbtn'+(on?"":" off")+'">'+swatchHtml(s.shape||"bar",s.color,on)+'<span>'+s.label+'</span></button>';
  }).join("");
  legEl.querySelectorAll("button[data-s]").forEach(function(b){
    b.onclick=function(){var k=b.getAttribute("data-s");vis[k]=!vis[k];draw();};
  });
}
function bindHitTargets(wrap,st,draw){
  wrap.querySelectorAll("rect[data-idx]").forEach(function(el){
    var i=Number(el.getAttribute("data-idx"));
    el.addEventListener("pointerenter",function(e){if(e.pointerType==="mouse"){st.active=i;draw();}});
    el.addEventListener("click",function(){st.pinned=st.pinned===i?null:i;st.active=null;draw();});
  });
  wrap.onpointerleave=function(){if(st.active!==null){st.active=null;draw();}};
}
function registerResponsiveChart(wrap,draw){
  redrawFns.push(draw);
  if(typeof ResizeObserver!=="undefined"){
    var lw=0;new ResizeObserver(function(es){var w=Math.floor(es[0]&&es[0].contentRect.width||0);if(w>0&&Math.abs(w-lw)>2){lw=w;draw();}}).observe(wrap);
  }
  draw();
}

function pickRow(r){
  var m=basisState.basis==="log";
  var inp=m?(r.measuredInputTokens??r.inputTokens??0):(r.inputTokens||0);
  var cread=m?(r.measuredCacheReadInputTokens??r.cacheReadInputTokens??0):(r.cacheReadInputTokens||0);
  var ccreate=m?(r.measuredCacheCreationInputTokens??r.cacheCreationInputTokens??0):(r.cacheCreationInputTokens||0);
  var dm=inp+cread+ccreate;
  return {
    date:r.date,
    prs:r.pullRequestCount||0,prsLeaf:r.leafPullRequestCount||0,prsProj:r.projectPullRequestCount||0,
    commits:r.commitCount||0,add:r.additions||0,del:r.deletions||0,lines:r.changedLines||0,
    cost:m?(r.measuredCostUsd??r.totalCostUsd??0):(r.totalCostUsd||0),
    runs:m?(r.measuredRunCount??r.runCount??0):(r.runCount||0),
    uncached:m?(r.measuredUncachedTokens??r.uncachedTokens??0):(r.uncachedTokens||0),
    inp:inp,
    out:m?(r.measuredOutputTokens??r.outputTokens??0):(r.outputTokens||0),
    cached:m?(r.measuredCachedTokens??r.cachedTokens??0):(r.cachedTokens||0),
    cread:cread,
    ccreate:ccreate,
    denom:dm,
    rate:dm>0?(cread/dm)*100:0,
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
function buildActivityRows(mode){
  var c={};SUM_KEYS.forEach(function(k){c[k]=0;});
  return raw.map(function(rawItem){
    var r=pickRow(rawItem);
    SUM_KEYS.forEach(function(k){c[k]+=r[k];});
    var src=mode==="daily"?r:{...c};
    var dm=src.inp+src.cread+src.ccreate;
    return {...src,denom:dm,rate:dm>0?(src.cread/dm)*100:0,date:rawItem.date.slice(5).replace("-","/"),fullDate:rawItem.date};
  });
}
function sumActivityTotals(){
  var c={};SUM_KEYS.forEach(function(k){c[k]=0;});
  raw.forEach(function(rawItem){var r=pickRow(rawItem);SUM_KEYS.forEach(function(k){c[k]+=r[k];});});
  c.denom=c.inp+c.cread+c.ccreate;
  c.rate=c.denom>0?(c.cread/c.denom)*100:0;
  return c;
}
function activityKpiCellsHtml(){
  return '<div><div class="ckpi-lbl"><span>'+swatchHtml("diamond","var(--c-lines)",true)+' コード変更行数</span></div><div class="ckpi-val mono" data-k="lines">—</div><div class="ckpi-sub mono" data-k="lines-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("circle","var(--c-prs)",true)+' PR作成数</span></div><div class="ckpi-val mono" data-k="prs">—</div><div class="ckpi-sub mono" data-k="prs-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("square","var(--c-commits)",true)+' コミット数</span><span class="badge mono" data-k="badge">全期間計</span></div><div class="ckpi-val mono" data-k="commits">—</div><div class="ckpi-sub mono" data-k="commits-sub">—</div></div>';
}
function fillActivityKpis(root,cur){
  root.querySelector('[data-k="lines"]').textContent=fmtInt(cur.lines)+" 行";
  root.querySelector('[data-k="lines-sub"]').textContent="+"+fmtInt(cur.add)+" / -"+fmtInt(cur.del);
  root.querySelector('[data-k="prs"]').textContent=fmtInt(cur.prs)+" 件";
  root.querySelector('[data-k="prs-sub"]').textContent="実装 "+fmtInt(cur.prsLeaf)+" · 統合 "+fmtInt(cur.prsProj);
  root.querySelector('[data-k="commits"]').textContent=fmtInt(cur.commits)+" 件";
  root.querySelector('[data-k="commits-sub"]').textContent="重複排除SHA計";
}

function syncTopBasis(){
  document.querySelectorAll("button[data-basis]").forEach(function(b){
    b.className="tbtn"+(b.getAttribute("data-basis")===basisState.basis?" on":"");
  });
  var kmeta=d.kpiMeta;
  if(kmeta){
    var src=basisState.basis==="log"?kmeta.measured:kmeta.estimated;
    var elCost=document.getElementById("top-kpi-cost");
    var elPAvg=document.getElementById("top-kpi-proj-avg");
    var elIAvg=document.getElementById("top-kpi-issue-avg");
    var elTok=document.getElementById("top-kpi-tokens");
    var elRate=document.getElementById("top-kpi-rate");
    if(elCost)elCost.textContent="$"+src.cost.toFixed(2);
    if(elPAvg&&typeof src.projAvg==="number")elPAvg.textContent="$"+src.projAvg.toFixed(2);
    if(elIAvg&&typeof src.issueAvg==="number")elIAvg.textContent="$"+src.issueAvg.toFixed(2);
    if(elTok)elTok.textContent=fmtInt(src.tokens);
    if(elRate)elRate.textContent=(src.rate*100).toFixed(1)+"%";
  }
  if(d.tableMeta){
    var off=basisState.basis==="log"?4:0;
    document.querySelectorAll("tr[data-row]").forEach(function(tr){
      var m=d.tableMeta[tr.getAttribute("data-row")];
      if(!m)return;
      var cs=tr.cells,sortable=!tr.classList.contains("c");
      [[1,m[off],"$"+m[off].toFixed(2)],[4,m[off+1],String(m[off+1])],[5,m[off+2],String(m[off+2])],[6,m[off+3],String(m[off+3])]].forEach(function(it){
        var td=cs[it[0]];if(!td)return;
        td.textContent=it[2];
        if(sortable)td.setAttribute("data-v",String(it[1]));
      });
    });
  }
  redrawFns.forEach(function(fn){fn();});
}
document.querySelectorAll("button[data-basis]").forEach(function(b){
  b.onclick=function(){basisState.basis=b.getAttribute("data-basis");syncTopBasis();};
});

function mountComboChart(cfg){
  var root=document.getElementById(cfg.id);
  if(!root)return;
  var vis={};cfg.series.forEach(function(s){vis[s.key]=true;});
  var st={mode:"daily",active:null,pinned:null,vis:vis};
  var modeHtml=cfg.dailyOnly?"":'<div class="tgrp"><button type="button" data-m="daily" class="tbtn on">日次</button><button type="button" data-m="cum" class="tbtn">累計</button></div>';
  root.innerHTML='<div class="chead"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="ctitle">'+cfg.title+'</span>'+modeHtml+'</div><div class="cleg"></div></div>'
    +'<div class="'+(cfg.kpiClass||"ckpis")+'">'+cfg.kpisHtml+'</div><div class="cwrap"></div>';
  var legEl=root.querySelector(".cleg"),wrap=root.querySelector(".cwrap");
  root.querySelectorAll("button[data-m]").forEach(function(b){
    b.onclick=function(){st.mode=b.getAttribute("data-m");draw();};
  });

  function draw(){
    syncHeaderControls(root,legEl,"data-m",st.mode,cfg.series,st.vis,draw);
    var rows=buildActivityRows(st.mode),idx=st.active!==null?st.active:st.pinned;
    var cur=idx!==null&&rows[idx]?rows[idx]:sumActivityTotals();
    var badge=idx!==null&&rows[idx]?(st.mode==="cum"?"〜"+rows[idx].date+"累計":rows[idx].date):"全期間計";
    root.querySelector('[data-k="badge"]').textContent=badge;
    cfg.updateKpis(root,cur);

    var W=Math.max(300,Math.floor(wrap.clientWidth||540)),compact=W<(cfg.compactWidth||460),H=232;
    if(rows.length===0){wrap.innerHTML=emptySvg(W,H);return;}
    var layout=cfg.computeScales(rows,st.vis,compact);
    var padL=layout.padL,padR=layout.padR,padT=16,padB=28,plotW=Math.max(100,W-padL-padR),plotH=H-padT-padB;
    var n=rows.length,stepX=plotW/n;
    var xAt=function(i){return padL+stepX*(i+0.5);};
    var yOf=function(v,m){return padT+plotH*(1-Math.min(v,m)/m);};

    var svg='<svg width="'+W+'" height="'+H+'" viewBox="0 0 '+W+' '+H+'" style="display:block;overflow:visible">';
    svg+='<text x="'+(padL-4)+'" y="'+(padT-4)+'" text-anchor="end" font-size="11">'+layout.leftHeader+'</text>';
    svg+='<text x="'+(W-padR+6)+'" y="'+(padT-4)+'" text-anchor="start" font-size="11" fill="var(--muted)">'+layout.rightHeader+'</text>';
    for(var s=0;s<=4;s++){
      var frac=s/4,y=(padT+plotH*(1-frac)).toFixed(1);
      svg+='<line x1="'+padL+'" y1="'+y+'" x2="'+(W-padR)+'" y2="'+y+'" stroke="var(--border)" stroke-width="1"'+(s===0?"":' stroke-dasharray="3,3"')+'/>';
      svg+='<text x="'+(padL-6)+'" y="'+(+y+4)+'" text-anchor="end" font-size="11" fill="var(--muted)" class="mono">'+layout.leftTick(frac)+'</text>';
      svg+='<text x="'+(W-padR+6)+'" y="'+(+y+4)+'" text-anchor="start" font-size="11" fill="var(--muted)" class="mono">'+layout.rightTick(frac)+'</text>';
    }
    if(idx!==null&&rows[idx]){
      svg+='<rect x="'+(padL+stepX*idx).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+plotH+'" fill="#0f172a" fill-opacity="0.05" rx="3"/>';
    }
    var activeBars=layout.bars.filter(function(b){return st.vis[b.key];});
    if(activeBars.length===2){
      var grpW=Math.max(7,Math.min(28,stepX*0.68)),gap=stepX>=14?2:1,bw=Math.max(2.5,(grpW-gap)/2);
      rows.forEach(function(r,i){
        var hi=idx===i;
        activeBars.forEach(function(b,bi){
          var val=r[b.key]||0;if(val<=0)return;
          var bx=bi===0?xAt(i)-gap/2-bw:xAt(i)+gap/2,by=yOf(val,b.max),bh=Math.max(2,padT+plotH-by);
          svg+='<rect x="'+bx.toFixed(1)+'" y="'+by.toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+bh.toFixed(1)+'" rx="1.5" fill="'+b.color+'" fill-opacity="'+(hi?0.58:0.32)+'" stroke="'+b.color+'" stroke-width="'+(hi?1.5:1)+'"/>';
        });
      });
    }else if(activeBars.length===1){
      var b0=activeBars[0],barW=Math.max(6,Math.min(26,stepX*0.56));
      rows.forEach(function(r,i){
        var val=r[b0.key]||0;if(val<=0)return;
        var bx=xAt(i)-barW/2,by=yOf(val,b0.max),bh=Math.max(2,padT+plotH-by),hi=idx===i;
        svg+='<rect x="'+bx.toFixed(1)+'" y="'+by.toFixed(1)+'" width="'+barW.toFixed(1)+'" height="'+bh.toFixed(1)+'" rx="2" fill="'+b0.color+'" fill-opacity="'+(hi?0.52:0.28)+'" stroke="'+b0.color+'" stroke-width="'+(hi?1.6:1.1)+'"/>';
      });
    }
    layout.lines.forEach(function(ln){
      if(!st.vis[ln.key])return;
      var pts=rows.map(function(r,i){return [xAt(i),yOf(r[ln.key]||0,ln.max)];});
      svg+=drawLineSeries(pts,ln.shape,ln.color,ln.width||2,idx);
    });
    svg+=renderDateTicks(rows.map(function(r){return r.date;}),xAt,stepX,padL,plotW,W,H,idx);
    rows.forEach(function(_,i){
      svg+='<rect data-idx="'+i+'" x="'+(padL+stepX*i).toFixed(1)+'" y="'+padT+'" width="'+stepX.toFixed(1)+'" height="'+(plotH+padB)+'" fill="transparent" style="cursor:pointer"/>';
    });
    svg+='</svg>';
    wrap.innerHTML=svg;
    bindHitTargets(wrap,st,draw);
  }
  registerResponsiveChart(wrap,draw);
}

function mountShareChart(cfg){
  var root=document.getElementById(cfg.id);
  if(!root)return;
  var cats=cfg.cats,vis={};cats.forEach(function(c){vis[c.key]=true;});
  var st={unit:"pct",active:null,pinned:null,vis:vis};
  var kpiCls=cats.length>4?"ckpis-6":"ckpis";
  root.innerHTML='<div class="chead"><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span class="ctitle">'+cfg.title+'</span><div class="tgrp"><button type="button" data-u="pct" class="tbtn on">割合 (100%)</button><button type="button" data-u="abs" class="tbtn">'+cfg.absLabel+'</button></div></div><div class="cleg"></div></div>'
    +'<div class="'+kpiCls+'">'+cats.map(function(c,ci){
      return '<div><div class="ckpi-lbl"><span>'+swatchHtml("bar",c.color,true)+' '+c.label+'</span>'+(ci===cats.length-1?'<span class="badge mono" data-k="badge">全期間計</span>':'')+'</div><div class="ckpi-val mono" data-k="v-'+c.key+'">—</div><div class="ckpi-sub mono" data-k="s-'+c.key+'">—</div></div>';
    }).join("")+'</div><div class="cwrap"></div>';
  var legEl=root.querySelector(".cleg"),wrap=root.querySelector(".cwrap");
  root.querySelectorAll("button[data-u]").forEach(function(b){
    b.onclick=function(){st.unit=b.getAttribute("data-u");draw();};
  });

  function draw(){
    var list=raw.map(pickRow);
    syncHeaderControls(root,legEl,"data-u",st.unit,cats,st.vis,draw);
    var sumAcc={};cats.forEach(function(c){sumAcc[c.key]=0;});
    list.forEach(function(r){cats.forEach(function(c){sumAcc[c.key]+=r[c.key]||0;});});
    var idx=st.active!==null?st.active:st.pinned;
    var cur=idx!==null&&list[idx]?list[idx]:sumAcc;
    var visTotal=cats.reduce(function(a,c){return a+(st.vis[c.key]?(cur[c.key]||0):0);},0);
    var badge=idx!==null&&list[idx]?list[idx].date.slice(5).replace("-","/"):"全期間計";
    root.querySelector('[data-k="badge"]').textContent=badge+" ("+cfg.fmtTotal(visTotal)+")";
    cats.forEach(function(c){
      var v=st.vis[c.key]?(cur[c.key]||0):0;
      root.querySelector('[data-k="v-'+c.key+'"]').textContent=visTotal>0?((v/visTotal)*100).toFixed(1)+"%":"0.0%";
      root.querySelector('[data-k="s-'+c.key+'"]').textContent=cfg.fmtSub(v,visTotal);
    });

    var W=Math.max(300,Math.floor(wrap.clientWidth||540)),compact=W<460,H=232;
    var padL=compact?44:52,padR=16,padT=16,padB=28,plotW=Math.max(100,W-padL-padR),plotH=H-padT-padB;
    if(list.length===0){wrap.innerHTML=emptySvg(W,H);return;}
    var dayTotals=list.map(function(r){return cats.reduce(function(a,c){return a+(st.vis[c.key]?(r[c.key]||0):0);},0);});
    var rawPeak=Math.max.apply(null,dayTotals);
    var maxAbs=cfg.niceMax?cfg.niceMax(rawPeak):niceCeil(rawPeak,cfg.isFloat);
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
        var v=r[c.key]||0;if(v<=0)return;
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
    bindHitTargets(wrap,st,draw);
  }
  registerResponsiveChart(wrap,draw);
}

function activityRightLines(rows){
  var maxCount=niceCeil(Math.max.apply(null,rows.map(function(r){return Math.max(r.prs,r.commits);})),false);
  var maxLines=niceCeil(Math.max.apply(null,rows.map(function(r){return r.lines;})),false);
  return {
    maxCount:maxCount,
    maxLines:maxLines,
    lines:[
      {key:"prs",shape:"circle",color:"var(--c-prs)",width:2,max:maxCount},
      {key:"commits",shape:"square",color:"var(--c-commits)",width:2,max:maxCount},
      {key:"lines",shape:"diamond",color:"var(--c-lines)",width:2.4,max:maxLines}
    ]
  };
}

mountComboChart({
  id:"chart-act-cost",
  title:"日次アクティビティ × AI コスト",
  series:[
    {key:"cost",label:"AIコスト",color:"var(--c-cost)",shape:"bar"},
    {key:"lines",label:"変更行数",color:"var(--c-lines)",shape:"diamond"},
    {key:"prs",label:"PR数",color:"var(--c-prs)",shape:"circle"},
    {key:"commits",label:"コミット数",color:"var(--c-commits)",shape:"square"}
  ],
  kpisHtml:'<div><div class="ckpi-lbl"><span>'+swatchHtml("bar","var(--c-cost)",true)+' AIコスト</span></div><div class="ckpi-val mono" data-k="cost">—</div><div class="ckpi-sub mono" data-k="cost-sub">—</div></div>'+activityKpiCellsHtml(),
  updateKpis:function(root,cur){
    root.querySelector('[data-k="cost"]').textContent="$"+cur.cost.toFixed(2);
    root.querySelector('[data-k="cost-sub"]').textContent=fmtInt(cur.runs)+" 実行";
    fillActivityKpis(root,cur);
  },
  computeScales:function(rows,_vis,compact){
    var maxCost=niceCeil(Math.max.apply(null,rows.map(function(r){return r.cost;})),true);
    var rt=activityRightLines(rows);
    return {
      padL:compact?46:54,padR:compact?68:92,
      leftHeader:'<tspan fill="var(--c-cost)">料金($)</tspan>',
      rightHeader:compact?"件 / 行":"件数 · 変更行数",
      leftTick:function(f){return fmtUsdAxis(maxCost*f);},
      rightTick:function(f){var c=Math.round(rt.maxCount*f),l=fmtShort(rt.maxLines*f);return compact?(c+"/"+l):(c+"件 · "+l+"行");},
      bars:[{key:"cost",color:"var(--c-cost)",max:maxCost}],
      lines:rt.lines
    };
  }
});

mountComboChart({
  id:"chart-act-tokens",
  title:"日次アクティビティ × トークン消費",
  kpiClass:"ckpis-5",
  compactWidth:480,
  series:[
    {key:"uncached",label:"キャッシュなし",color:"var(--c-uncached)",shape:"bar"},
    {key:"cached",label:"キャッシュあり",color:"var(--c-cached)",shape:"bar"},
    {key:"lines",label:"変更行数",color:"var(--c-lines)",shape:"diamond"},
    {key:"prs",label:"PR数",color:"var(--c-prs)",shape:"circle"},
    {key:"commits",label:"コミット数",color:"var(--c-commits)",shape:"square"}
  ],
  kpisHtml:'<div><div class="ckpi-lbl"><span>'+swatchHtml("bar","var(--c-uncached)",true)+' キャッシュなし</span></div><div class="ckpi-val mono" data-k="uncached">—</div><div class="ckpi-sub mono" data-k="uncached-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("bar","var(--c-cached)",true)+' キャッシュあり</span></div><div class="ckpi-val mono" data-k="cached">—</div><div class="ckpi-sub mono" data-k="cached-sub">—</div></div>'
    +activityKpiCellsHtml(),
  updateKpis:function(root,cur){
    root.querySelector('[data-k="uncached"]').textContent=fmtInt(cur.uncached)+" tok";
    root.querySelector('[data-k="uncached-sub"]').textContent="In "+fmtShort(cur.inp)+" · Out "+fmtShort(cur.out);
    root.querySelector('[data-k="cached"]').textContent=fmtInt(cur.cached)+" tok";
    root.querySelector('[data-k="cached-sub"]').textContent="読取 "+fmtShort(cur.cread)+" · 生成 "+fmtShort(cur.ccreate)+" ("+cur.rate.toFixed(1)+"%)";
    fillActivityKpis(root,cur);
  },
  computeScales:function(rows,vis,compact){
    var maxUncached=niceCeil(Math.max.apply(null,rows.map(function(r){return r.uncached;})),false);
    var maxCached=niceCeil(Math.max.apply(null,rows.map(function(r){return r.cached;})),false);
    var showU=vis.uncached,showC=vis.cached;
    var rt=activityRightLines(rows);
    return {
      padL:showU&&showC?(compact?76:90):(compact?46:54),padR:compact?68:92,
      leftHeader:showU&&showC?'<tspan fill="var(--c-uncached)">なし</tspan><tspan fill="var(--muted)"> / </tspan><tspan fill="var(--c-cached)">あり</tspan>':showC?'<tspan fill="var(--c-cached)">キャッシュTok</tspan>':'<tspan fill="var(--c-uncached)">非キャッシュTok</tspan>',
      rightHeader:compact?"件 / 行":"件数 · 変更行数",
      leftTick:function(f){
        var u=fmtShort(maxUncached*f),ca=fmtShort(maxCached*f);
        return showU&&showC?'<tspan fill="var(--c-uncached)">'+u+'</tspan><tspan fill="var(--muted)"> / </tspan><tspan fill="var(--c-cached)">'+ca+'</tspan>':showC?'<tspan fill="var(--c-cached)">'+ca+'</tspan>':'<tspan fill="var(--c-uncached)">'+u+'</tspan>';
      },
      rightTick:function(f){var c=Math.round(rt.maxCount*f),l=fmtShort(rt.maxLines*f);return compact?(c+"/"+l):(c+"件 · "+l+"行");},
      bars:[
        {key:"uncached",color:"var(--c-uncached)",max:maxUncached},
        {key:"cached",color:"var(--c-cached)",max:maxCached}
      ],
      lines:rt.lines
    };
  }
});

mountComboChart({
  id:"chart-cache-hit",
  title:"日次キャッシュヒット率",
  dailyOnly:true,
  series:[
    {key:"rate",label:"ヒット率",color:"var(--c-hit)",shape:"bar"},
    {key:"cread",label:"キャッシュ読取",color:"var(--c-cached)",shape:"circle"},
    {key:"ccreate",label:"キャッシュ生成",color:"var(--c-cost)",shape:"square"}
  ],
  kpisHtml:'<div><div class="ckpi-lbl"><span>'+swatchHtml("bar","var(--c-hit)",true)+' キャッシュヒット率</span></div><div class="ckpi-val mono" data-k="rate">—</div><div class="ckpi-sub mono" data-k="rate-sub">—</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("circle","var(--c-cached)",true)+' キャッシュ読取</span></div><div class="ckpi-val mono" data-k="cread">—</div><div class="ckpi-sub mono">cache_read</div></div>'
    +'<div><div class="ckpi-lbl"><span>'+swatchHtml("square","var(--c-cost)",true)+' キャッシュ生成</span></div><div class="ckpi-val mono" data-k="ccreate">—</div><div class="ckpi-sub mono">cache_creation</div></div>'
    +'<div><div class="ckpi-lbl"><span>非キャッシュ入力</span><span class="badge mono" data-k="badge">全期間計</span></div><div class="ckpi-val mono" data-k="inp">—</div><div class="ckpi-sub mono">input_tokens</div></div>',
  updateKpis:function(root,cur){
    root.querySelector('[data-k="rate"]').textContent=cur.rate.toFixed(1)+"%";
    root.querySelector('[data-k="rate-sub"]').textContent="総入力 "+fmtShort(cur.denom)+" tok";
    root.querySelector('[data-k="cread"]').textContent=fmtInt(cur.cread)+" tok";
    root.querySelector('[data-k="ccreate"]').textContent=fmtInt(cur.ccreate)+" tok";
    root.querySelector('[data-k="inp"]').textContent=fmtInt(cur.inp)+" tok";
  },
  computeScales:function(rows,_vis,compact){
    var maxTok=niceCeil(Math.max.apply(null,rows.map(function(r){return Math.max(r.cread,r.ccreate);})),false);
    return {
      padL:compact?46:54,padR:compact?54:68,
      leftHeader:'<tspan fill="var(--c-hit)">ヒット率</tspan>',
      rightHeader:"Tok",
      leftTick:function(f){return Math.round(f*100)+"%";},
      rightTick:function(f){return fmtShort(maxTok*f);},
      bars:[{key:"rate",color:"var(--c-hit)",max:100}],
      lines:[
        {key:"cread",shape:"circle",color:"var(--c-cached)",width:2,max:maxTok},
        {key:"ccreate",shape:"square",color:"var(--c-cost)",width:2,max:maxTok}
      ]
    };
  }
});

var STAGE_COLORS=[
  {suffix:"Dec",label:"Decompose",color:"var(--c-st-dec)"},
  {suffix:"Spec",label:"Spec",color:"var(--c-st-spec)"},
  {suffix:"Impl",label:"Implement",color:"var(--c-st-impl)"},
  {suffix:"Rev",label:"Review",color:"var(--c-st-rev)"},
  {suffix:"Revis",label:"Revise",color:"var(--c-st-revis)"},
  {suffix:"Oth",label:"Other",color:"var(--c-st-oth)"}
];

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
  cats:STAGE_COLORS.map(function(s){return {key:"st"+s.suffix,label:s.label,color:s.color};}),
  fmtAxis:fmtUsdAxis,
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
  cats:STAGE_COLORS.map(function(s){return {key:"lt"+s.suffix,label:s.label,color:s.color};}),
  fmtAxis:fmtDurAxis,
  fmtTotal:fmtDur,
  fmtSub:function(v){return fmtDur(v);}
});
})();`;
