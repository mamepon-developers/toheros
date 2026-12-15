import { injectable } from "inversify";
import type {
  CostDashboardDailyActivityDto,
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
      dailyActivity: this.toPlainDailyActivity(result),
    });
    return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><title>Cost Dashboard</title>
<style>${STYLE}</style></head><body>
<h1>Cost Dashboard</h1>
<section id="kpis" class="kpis">${kpis}</section>
<section id="daily-analytics"><h2>日次アクティビティ・トークン消費・PR開発割合</h2><div class="cgrid"><div id="chart-act-cost" class="ccard"></div><div id="chart-act-uncached" class="ccard"></div><div id="chart-act-cached" class="ccard"></div><div id="chart-pr-share" class="ccard"></div></div></section>
<section id="daily"><h2>日次コスト推移</h2>${this.dailySvg(result)}</section>
<section id="stages"><h2>工程別内訳</h2>${this.stageBlock(result.stages)}</section>
<section id="projects"><h2>Project</h2>${this.projectTable(result, titles)}</section>
<section id="issues"><h2>単体 Issue</h2>${this.issueTable(result.standaloneIssues, titles)}</section>
<section id="downloads"><button id="dl-csv" type="button">CSV ダウンロード</button><button id="dl-json" type="button">JSON ダウンロード</button></section>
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
    }));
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
