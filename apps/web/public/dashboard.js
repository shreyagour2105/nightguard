"use strict";
const $ = (id) => document.getElementById(id);
const html = (value) => String(value ?? "—").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const arr = (value) => Array.isArray(value) ? value : [];
const str = (value) => typeof value === "string" ? value : "";
const num = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
const obj = value => value && typeof value === "object" && !Array.isArray(value);
const fmt = value => value == null ? "—" : String(value);
const trim = (value, size = 90) => str(value).length > size ? str(value).slice(0,size) + "…" : str(value);
const local = ["localhost","127.0.0.1","[::1]"].includes(location.hostname);
const routes = {
  overview:["Overview","Review your overnight security maintenance."],
  runs:["Shift activity","Inspect execution steps, agent responses and recovery checkpoints."],
  findings:["Findings","Review dependency vulnerabilities and SonarQube issues reported by your scan."],
  remediations:["Remediations","Inspect proposed changes and verification evidence before taking action."],
  evidence:["Evidence","Trace every recorded action back to its source."],
  report:["Morning report","Review the shift and export the recorded results."],
  settings:["Settings & setup","Connect your local workspace and manage the evidence you inspect."]
};
const severityOrder = ["critical","high","medium","low","info"];
const eventNames = {started:"Shift started",recovered:"Process recovered",audit:"Dependency audit",sonar:"SonarQube scan",inference:"Agent response",proposal:"Tirion proposal",failed:"Attempt failed",heartbeat:"Heartbeat",complete:"Shift completed",incomplete:"Shift incomplete","verification-result":"Verification result","scout-decision":"Scout decision","advisory":"Advisory"};
let data = null;
let online = false;
let busy = false;
let selectedSeverity = "all";
let selectedSource = "all";
let query = "";
let eventFilter = "all";
let page = "overview";
let runFiles = [];
const empty = (title, message, icon = "◇", action = true) => '<div class="empty-state"><div class="empty-icon" aria-hidden="true">'+icon+'</div><h3>'+html(title)+'</h3><p>'+html(message)+'</p>'+(action?'<button class="button" data-action="import">Import run</button>':'')+'</div>';
const smallEmpty = (title, message, icon = "≋") => '<div class="mini-empty"><div class="empty-icon" aria-hidden="true">'+icon+'</div><div><h3>'+html(title)+'</h3><p>'+html(message)+'</p></div></div>';
function pill(label,style="") {return '<span class="status-pill '+style+'">'+html(label)+'</span>';}
function panel(title, subtitle, content, action="") {return '<section class="panel"><div class="panel-head"><div><h2>'+html(title)+'</h2>'+(subtitle?'<p>'+html(subtitle)+'</p>':'')+'</div>'+action+'</div>'+content+'</section>';}
function metric(label,value,note,symbol) {return '<article class="metric"><div class="metric-label">'+html(label)+'<span class="metric-symbol" aria-hidden="true">'+symbol+'</span></div><div class="metric-value">'+html(value)+'</div><div class="metric-foot">'+html(note)+'</div></article>';}
function date(value) {
  const t = Date.parse(str(value));
  if (!Number.isFinite(t)) return "—";
  return new Intl.DateTimeFormat("en-GB",{day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false,timeZone:"Asia/Kolkata"}).format(t)+" IST";
}
function duration(ms) {
  if (num(ms) == null) return "—";
  const seconds = Math.floor(ms / 1000);
  return String(Math.floor(seconds/3600)).padStart(2,"0")+"h "+String(Math.floor(seconds%3600/60)).padStart(2,"0")+"m";
}
function severity(value) {
  const s = str(value).toLowerCase();
  const map = {blocker:"critical",major:"high",moderate:"medium",minor:"low"};
  return severityOrder.includes(s) ? s : map[s] || "info";
}
function sevBadge(s) {return '<span class="severity-tag '+severity(s)+'"><i class="severity-dot"></i>'+html(severity(s))+'</span>';}
function normalizeFinding(item,source) {
  if (!obj(item)) return null;
  let name = str(item.packageName || item.name || item.file || item.component);
  if (!name) return null;
  const fixed = typeof item.fix === "object" && item.fix?.name === name ? str(item.fix.version) : str(item.fixedVersion);
  return {name, source, severity:severity(item.severity), current:str(item.installedVersion || item.range), fixed, title:str(item.title || item.text || item.rule || name), raw:item};
}
function emptyData(id, type) {
  return {id, type, source:"",phase:"unknown",status:"Recorded snapshot",active:null,cycles:null,failures:null,smoke:null,model:"",events:[],findings:[],counts:null,sonar:null,audited:false,repos:null,started:"",last:"",raw:[]};
}
function parseRecords(text) {
  if (!text.trim()) throw Error("The selected file is empty.");
  let parsed;
  try {parsed=JSON.parse(text);} catch {return text.trim().split(/\r?\n/).filter(line=>line.trim()).map(line=>JSON.parse(line));}
  if (Array.isArray(parsed)) return parsed;
  if (obj(parsed) && Array.isArray(parsed.records)) return parsed.records;
  return [parsed];
}
function addEvent(run,event) {
  const key=JSON.stringify(event);
  run.seenEvents ??= new Set();
  if (!run.seenEvents.has(key)) {run.seenEvents.add(key);run.events.push(event);}
}
function buildWorker(records) {
  const byId = new Map();
  for (const record of records) {
    if (!obj(record)) continue;
    const id = str(record.id);
    const isSummary = num(record.activeMs) !== null && typeof record.phase === "string";
    const isEvent = typeof record.kind === "string" && Number.isFinite(Date.parse(str(record.at)));
    if (!id || (!isSummary && !isEvent)) continue;
    if (!byId.has(id)) byId.set(id,emptyData(id,"worker"));
    const run=byId.get(id);
    if (isSummary) {
      run.active=num(record.activeMs);run.phase=str(record.phase);run.cycles=num(record.cycles);run.failures=num(record.failures);run.smoke=typeof record.smoke==="boolean"?record.smoke:null;
    }
    if (isEvent) addEvent(run,record);
  }
  if (!byId.size) throw Error("No supported worker records found. Export a summary and event log with scripts/report.mjs.");
  return [...byId.values()].map(run=>{
    run.events.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
    let latestAudit=null;
    for (const e of run.events) {
      if (e.kind==="started" && !run.started) run.started=e.at;
      if (e.kind==="audit") latestAudit=e;
      if (e.kind==="sonar") run.sonar=e;
      if (e.model) run.model=str(e.model);
      if (e.kind==="complete") run.status="Completed";
      if (e.kind==="incomplete") run.status="Incomplete";
    }
    if (run.phase==="complete") run.status="Completed";
    if (run.events.length) run.last=run.events.at(-1).at;
    delete run.seenEvents;
    if (latestAudit) {
      run.audited=true;run.repos=1;
      run.findings=arr(latestAudit.packages).map(x=>normalizeFinding(x,"npm audit")).filter(Boolean);
      if (obj(latestAudit.counts)) run.counts={critical:num(latestAudit.counts.critical),high:num(latestAudit.counts.high),medium:num(latestAudit.counts.moderate ?? latestAudit.counts.medium),low:num(latestAudit.counts.low),info:num(latestAudit.counts.info),total:num(latestAudit.counts.total)};
    }
    if (run.sonar) {
      const issues=Array.isArray(run.sonar.issues)?run.sonar.issues:arr(run.sonar.sonarqubeIssues);
      run.findings.push(...issues.map(x=>normalizeFinding(x,"SonarQube")).filter(Boolean));
    }
    run.raw=[...records.filter(r=>obj(r)&&r.id===run.id)];
    return run;
  });
}
function fromApi(snapshot) {
  if (!obj(snapshot) || !str(snapshot.runId) || !obj(snapshot.scanResults)) throw Error("Invalid scan response.");
  const run=emptyData(snapshot.runId,"local scan");
  const s=snapshot.scanResults;
  run.source="Local workspace API";
  run.phase=str(snapshot.currentPhase || snapshot.workflow);run.status=str(snapshot.metadata?.status || snapshot.status);
  run.started=str(snapshot.createdAt);run.last=str(snapshot.updatedAt);
  run.repos=num(snapshot.metadata?.repositoriesChecked);
  run.audited=true;run.findings=[...arr(s.npmFindings).map(x=>normalizeFinding(x,"npm audit")),...arr(s.sonarqubeIssues).map(x=>normalizeFinding(x,"SonarQube"))].filter(Boolean);
  run.counts={critical:num(s.criticalCount),high:num(s.highCount),medium:num(s.mediumCount),low:num(s.lowCount),info:null,total:num(s.totalFindings)};
  let chain=snapshot.evidenceChain;
  try {if (typeof chain==="string") chain=JSON.parse(chain);}catch{chain=null;}
  run.events=arr(chain?.evidence).filter(obj).map(e=>({...e,kind:str(e.type)||"evidence",at:str(e.timestamp)}));
  run.raw=[snapshot];
  return run;
}
function showNotice(message,error=false) {
  const el=$("notification");el.textContent=message;el.className=error?"error":"";el.hidden=false;
}
function clearNotice() {$("notification").hidden=true;}
function countFindings() {return data?.counts?.total ?? (data?.audited ? data.findings.length : null);}
function hasRun() {return data !== null;}
function isLiveScan() {return online && data?.type==="local scan" && data.source==="Local workspace API";}
function statusStyle() {return data?.status.toLowerCase()==="completed"?"good":data?.status.toLowerCase()==="incomplete"||data?.status.toLowerCase()==="cancelled"?"bad":"";}
function reportDownload() {
  if (!data) return;
  const content=JSON.stringify({format:"NightGuard inspected records",runId:data.id,source:data.type,records:data.raw},null,2);
  const url=URL.createObjectURL(new Blob([content],{type:"application/json"}));
  const link=document.createElement("a");link.href=url;link.download="nightguard-"+data.id.replace(/[^a-zA-Z0-9-]/g,"").slice(0,60)+".json";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function connection() {
  const s=data?data.type==="worker"?"Imported worker evidence":isLiveScan()?"Local scan connected":"Local scan snapshot":online?"Local API connected":"No run loaded";
  $("top-status").textContent=s;
  $("top-dot").className="status-dot "+(online?"good":data?"warn":"");
  $("side-dot").className=$("top-dot").className;
  $("side-status").textContent=online?"Local API available":data?"Snapshot inspection":"No run selected";
  $("side-subtitle").textContent=data?trim(data.id,22):online?"Ready for a local scan":"Import logs from your worker";
  $("nav-findings").textContent=fmt(countFindings());
}
function renderHeading() {
  const [title,desc]=routes[page];
  let action="";
  if (page==="overview") {
    action='<a class="button" href="https://github.com/shreyagour2105/nightguard" target="_blank" rel="noopener noreferrer">View repository ↗</a>';
  } else if(page==="report"||page==="evidence") {
    action='<button class="button primary" data-action="export" '+(!data?"disabled":"")+'>↓ Export records</button>';
  } else if (page==="runs" && isLiveScan()) {
    action='<button class="button" data-action="refresh" '+(busy?"disabled":"")+'>Refresh snapshot</button><button class="button danger" data-action="stop" '+(busy||data.status!=="running"?"disabled":"")+'>Stop local scan</button>';
  }
  $("page-heading").innerHTML='<div class="page-head"><div><h1>'+html(title)+'</h1><p>'+html(desc)+'</p></div><div class="heading-actions">'+action+'</div></div>';
}
function banner() {
  const measured=num(data?.active);
  const pct=measured==null?0:Math.round(Math.min(100,(measured/21600000)*100));
  const headline=data?(data.type==="worker"?"Your overnight shift":"Your local security scan"):"Let your agents take the night shift.";
  const description=data?(data.type==="worker"?"Inspect the checkpoints, decisions and findings in your imported worker reports.":"Inspect your local scan. It is separate from the durable overnight worker."):"Review dependency audits, agent decisions and recovery evidence in one workspace.";
  const label=data?(data.type==="worker"?"Imported snapshot":"Local scan"):"Awaiting run";
  return '<section class="shift-hero"><div class="hero-copy"><span class="hero-state"><span class="hero-dot"></span>'+html(label)+'</span><h2>'+html(headline)+'</h2><p>'+html(description)+'</p><div class="hero-actions"><button class="button primary" data-action="'+(online?"scan":"import")+'" '+(busy?"disabled":"")+'>'+(online?"Start local scan":"Import run evidence")+' <span aria-hidden="true">↗</span></button><a class="button hero-secondary" href="'+(data?"#runs":"#settings")+'">'+(data?"Inspect activity":"Setup guide")+' <span aria-hidden="true">→</span></a></div></div><div class="hero-run"><div class="progress-orbit" style="--progress:'+pct+'%" role="img" aria-label="'+html(measured==null?"No measured runtime":pct+" percent of six-hour target")+'"><div class="progress-center"><span class="orbit-kicker">NIGHT SHIFT</span><strong>'+html(measured==null?"—":duration(measured))+'</strong><span>of 6h target</span></div></div><span class="hero-foot">'+html(measured==null?"Awaiting measured runtime":data.smoke===true?"Smoke-test runtime": "Recorded worker time")+'</span></div></section>';
}
const phaseDefs=[
  ["audit","Scan","Dependencies / Sonar","◎"],
  ["scout","Scout","Assess findings","◇"],
  ["remediator","Remediator","Plan the fix","↗"],
  ["gatekeeper","Gatekeeper","Evaluate changes","✓"]
];
function pipeline() {
  const seen = new Set();
  for(const e of arr(data?.events)){
    if(e.kind==="audit") seen.add("audit");
    if(e.kind==="inference") seen.add(e.role);
  }
  let current=data?.phase||"";
  if(current==="sonar")current="audit";
  if(current==="tirion")current="remediator";
  const steps=phaseDefs.map(([id,title,desc,icon])=>{
    const state=seen.has(id)?"done":current===id?"active":"";
    return '<div class="phase '+state+'"><div class="phase-icon" aria-hidden="true">'+(state==="done"?"✓":icon)+'</div><strong>'+title+'</strong><small>'+desc+'</small><small>'+ (state==="done"?"Recorded":state==="active"?"Last checkpoint":"Awaiting evidence")+'</small></div>';
  }).join("");
  return '<div class="panel-body"><div class="phase-track">'+steps+'</div><div class="trace-meta"><dl><dt>Run ID</dt><dd class="mono" title="'+html(data?.id)+'">'+html(data?trim(data.id,36):"Not loaded")+'</dd></dl><dl><dt>Last recorded activity</dt><dd class="mono">'+html(date(data?.last))+'</dd></dl><dl><dt>Recovery events</dt><dd>'+html(data?.type==="worker"&&data.events.length?data.events.filter(x=>x.kind==="recovered").length:"—")+'</dd></dl><dl><dt>Execution mode</dt><dd>'+html(data?.smoke===true?"Smoke test":data?.smoke===false?"Overnight worker":data?.type==="local scan"?"Local scan":"Not recorded")+'</dd></dl></div></div>';
}
function severityBreakdown() {
  const counts=severityOrder.map(s=>data?.counts?.[s] ?? null);
  const total=counts.reduce((a,b)=>a+(b||0),0);
  return '<div class="panel-body"><div class="severity-track" aria-label="Recorded severity distribution">'+counts.map((n,i)=>n&&total?'<span class="'+severityOrder[i]+'" style="width:'+ (n/total*100).toFixed(2)+'%"></span>':'').join("")+'</div>'+severityOrder.map((s,i)=>'<div class="legend-row"><span class="legend-label"><i class="severity-dot '+s+'"></i>'+s[0].toUpperCase()+s.slice(1)+'</span><span class="severity-number">'+html(fmt(counts[i]))+'</span></div>').join("")+'</div>';
}
function describeEvent(e) {
  if(e.kind==="inference")return (str(e.role)||"Agent")+" · response recorded";
  if(e.kind==="audit")return "npm audit · "+fmt(num(e.counts?.total))+" reported";
  if(e.kind==="recovered")return "Worker resumed from a saved checkpoint";
  if(e.kind==="proposal")return "Proposed change recorded for review";
  if(e.kind==="failed")return "Phase: "+str(e.phase);
  return trim(str(e.description)||str(e.model)||str(e.reference)||str(e.kind),120);
}
function timeline(events,max=Infinity) {
  return '<ul class="timeline">'+events.slice(0,max).map(e=>'<li><div><h3>'+html(eventNames[e.kind]||e.kind)+'</h3><p>'+html(describeEvent(e))+'</p></div><time>'+html(date(e.at))+'</time></li>').join("")+'</ul>';
}
function integrationRows(){
  const hasOmega=Boolean(data?.events.some(e=>e.kind==="inference"));
  const hasTirion=Boolean(data?.events.some(e=>e.kind==="proposal"));
  const hasSonar=Boolean(data?.sonar);
  const items=[
    ["omega","Ω","Omega","Agent orchestration",hasOmega?"Agent response recorded":"Inspect agent activity","#runs",hasOmega],
    ["tirion","T","Tirion","Coding & remediation",hasTirion?"Proposal recorded":"Review proposed changes","#remediations",hasTirion],
    ["sonar","S","SonarQube","Code quality & security",hasSonar?"Scan recorded · view gate":"Open quality gate","https://sonarcloud.io/dashboard?id=shreyagour2105_nightguard",hasSonar]
  ];
  return '<div class="toolchain-grid">'+items.map(([kind,mark,name,caption,status,link,recorded])=>'<a href="'+link+'" class="toolchain-card '+kind+'" '+(kind==="sonar"?'target="_blank" rel="noopener noreferrer"':'')+'><span class="tool-icon" aria-hidden="true">'+mark+'</span><div class="tool-details"><h3>'+name+'</h3><p>'+caption+'</p><span class="tool-link '+(recorded?'recorded':'')+'">'+status+' ↗</span></div></a>').join("")+'</div><div class="toolchain-note"><span aria-hidden="true">i</span>'+html(data?"Integration evidence reflects your imported run. A recorded scan does not establish that the quality gate passed.":"Import an actual run to inspect tool execution. The quality gate is available directly in SonarQube.")+'</div>';
}
function overview() {
  return banner()+'<div class="section-heading"><h2>Shift at a glance</h2><span>'+html(data?"Recorded metrics":"Awaiting run evidence")+'</span></div><div class="metrics">'+
    metric("Active runtime",duration(data?.active),data?.active==null?"Six-hour target":"Recorded worker time","◷")+
    metric("Repositories checked",fmt(data?.repos),data?.audited?"Audit recorded":"Discovery pending","▦")+
    metric("Findings",fmt(countFindings()),data?.audited?(data.type==="worker"?"Latest npm audit count":"Latest recorded scan"):"Awaiting audit","◇")+
    metric("Completed cycles",fmt(data?.cycles),data?.cycles==null?"Awaiting execution":"Recorded worker cycles","✓")+
    '</div><div class="split">'+panel("Agent workflow","Execution checkpoints",pipeline(),'<a class="text-link" href="#runs">Inspect run ↗</a>')+
    panel("Severity breakdown",data?.type==="worker"?"Latest dependency audit":"Recorded scan results",severityBreakdown(),'<a class="text-link" href="#findings">View findings ↗</a>')+
    '</div>'+panel("Recent activity","Latest execution events",'<div class="panel-body">'+(data?.events.length?timeline([...data.events].reverse(),3):smallEmpty("Your activity timeline","Import a worker event log to see the decisions and checkpoints."))+'</div>','<a class="text-link" href="#runs">View activity ↗</a>')+
    '<div class="section-heading toolchain-heading"><h2>Integrated toolchain</h2><a class="text-link" href="#evidence">Inspect evidence ↗</a></div>'+integrationRows();
}
function findings() {
  if(!data) return panel("Security queue","No scan connected",empty("No security findings loaded","Import audit evidence or start a local scan in your workspace."));
  const controls='<div class="toolbar"><input id="finding-search" class="filter-input" type="search" aria-label="Search findings" placeholder="Search package, issue, or file…" value="'+html(query)+'"><select class="filter-select" id="severity-filter" aria-label="Severity"><option value="all">All severities</option>'+severityOrder.map(s=>'<option value="'+s+'" '+(s===selectedSeverity?"selected":"")+'>'+s[0].toUpperCase()+s.slice(1)+'</option>').join("")+'</select><select id="source-filter" class="filter-select" aria-label="Source"><option value="all">All sources</option>'+["npm audit","SonarQube"].map(s=>'<option '+(s===selectedSource?"selected":"")+'>'+s+'</option>').join("")+'</select><span class="filter-count" id="finding-count"></span></div>';
  return '<div class="callout">Counts reflect recorded evidence. Worker package details may be capped and SonarQube worker exports may contain only aggregate counts; a missing finding is not proof of safety.</div>'+panel("Security queue","Latest recorded finding details",controls+'<div id="finding-table"></div>');
}
function filteredFindings() {
  const q=query.toLowerCase();
  return data.findings.map((f,index)=>({...f,index})).filter(f=>(selectedSeverity==="all"||selectedSeverity===f.severity)&&(selectedSource==="all"||selectedSource===f.source)&&(!q||[f.name,f.title,f.current,f.fixed].some(s=>s.toLowerCase().includes(q)))).sort((a,b)=>severityOrder.indexOf(a.severity)-severityOrder.indexOf(b.severity));
}
function renderFindingTable() {
  if(!$("finding-table"))return;
  const found=filteredFindings();
  $("finding-count").textContent=found.length+" of "+data.findings.length+" records";
  $("finding-table").innerHTML=found.length?'<div class="table-scroll"><table><thead><tr><th>Finding</th><th>Severity</th><th>Source</th><th>Affected</th><th>Suggested fix</th><th>Details</th></tr></thead><tbody>'+found.map(f=>'<tr><td><strong>'+html(f.name)+'</strong><small>'+html(trim(f.title,80))+'</small></td><td>'+sevBadge(f.severity)+'</td><td>'+html(f.source)+'</td><td class="mono">'+html(f.current||"—")+'</td><td class="mono">'+html(f.fixed||"Not recorded")+'</td><td><button class="text-link" data-action="finding" data-index="'+f.index+'">Inspect ↗</button></td></tr>').join("")+'</tbody></table></div>':empty(data.audited?"No matching finding details":"Audit not recorded",data.audited?"Adjust the filters or import a more complete report.":"This run does not contain audit evidence.","◇",false);
}
function eventTable(events,filter=false) {
  const list=events.map((e,index)=>({e,index})).filter(({e})=>!filter||eventFilter==="all"||eventFilter===e.kind).reverse();
  if(!list.length) return empty("No matching events","The selected run does not contain events of this type.","≋",false);
  return '<div class="table-scroll"><table><thead><tr><th>Event</th><th>Timestamp (IST)</th><th>Recorded detail</th><th>Inspect</th></tr></thead><tbody>'+list.map(({e,index})=>'<tr><td><strong>'+html(eventNames[e.kind]||e.kind)+'</strong></td><td class="mono">'+html(date(e.at))+'</td><td>'+html(describeEvent(e))+'</td><td><button class="text-link" data-action="event" data-index="'+data.events.indexOf(events[index])+'">Open ↗</button></td></tr>').join("")+'</tbody></table></div>';
}
function runs() {
  if(!data)return panel("Run history","Imported worker records",empty("No run selected","Select your actual summary and JSONL event files. Nothing is recorded here until you load evidence.","≋"));
  const kinds=[...new Set(data.events.map(e=>e.kind))];
  return '<div class="split">'+panel("Execution checkpoints","Recorded agent progress",pipeline())+panel("Run details","Recorded metadata",'<div class="panel-body"><div class="detail-grid">'+[
    ["Run status",data.status],["Worker phase",data.phase],["Model",data.model||"Not recorded"],["Active time",duration(data.active)],["Failures",fmt(data.failures)],["Last event",date(data.last)]
  ].map(([k,v])=>'<dl><dt>'+html(k)+'</dt><dd>'+html(v)+'</dd></dl>').join("")+'</div></div>')+'</div>'+panel("Activity log","Events shown newest first",'<div class="toolbar"><label for="event-filter" class="muted">Event type</label><select id="event-filter" class="filter-select"><option value="all">All events</option>'+kinds.map(k=>'<option value="'+html(k)+'" '+(eventFilter===k?"selected":"")+'>'+html(eventNames[k]||k)+'</option>').join("")+'</select><span class="filter-count">'+data.events.length+' events loaded</span></div><div id="events-table">'+eventTable(data.events,true)+'</div>');
}
function remediations() {
  const events=arr(data?.events).filter(e=>["proposal","verification-result"].includes(e.kind)||e.kind==="inference"&&["remediator","gatekeeper"].includes(e.role));
  return '<div class="callout">Human review required. A model response or transient local proposal is not a verified patch or a published pull request.</div>'+panel("Remediation review","Proposals and review responses from the selected run",data&&events.length?eventTable(events):empty("No remediation evidence",data?"No proposal or review response appears in the loaded records.":"Import a worker event log to inspect proposed fixes and verification evidence.","↗",!data));
}
function evidence() {
  return panel("Evidence chain","Recorded event data, including identifiers and timestamps",data?eventTable(data.events):empty("No evidence loaded","Import the actual run log to inspect recorded events. Imported evidence is not independently authenticated.","☷"));
}
function report() {
  if(!data)return panel("Morning report","Evidence-backed shift summary",empty("Report not available","Load a worker report to generate a readable summary without inventing results.","▤"));
  const proposals=data.events.filter(e=>e.kind==="proposal").length;
  const rec=data.events.filter(e=>e.kind==="recovered").length;
  const six=data.type==="worker"&&data.smoke===false&&data.active>=21600000&&data.status==="Completed";
  return panel("Shift summary","Run "+data.id,'<div class="panel-body report-body"><h2>'+html(data.status)+'</h2><p>This report summarizes imported or local records; it does not independently attest their authenticity.</p><h2>What happened</h2><ul><li>Active runtime: '+html(duration(data.active))+'</li><li>Repositories checked: '+html(fmt(data.repos))+'</li><li>Recorded findings: '+html(fmt(countFindings()))+'</li><li>Completed cycles: '+html(fmt(data.cycles))+'</li><li>Recovery events in loaded log: '+html(data.events.length?rec:"—")+'</li><li>Recorded local proposals: '+html(data.events.length?proposals:"—")+'</li></ul><h2>Six-hour shift evidence</h2>'+pill(six?"Six-hour completion reported":"Six-hour completion not established",six?"good":"warn")+'<h2>What needs your attention</h2><p>Review findings and proposed changes. Confirm the SonarQube quality gate on the main branch separately and inspect recovery evidence before submission.</p><p><a class="text-link" href="#findings">Review findings ↗</a> &nbsp; <a class="text-link" href="#evidence">Inspect evidence ↗</a></p></div>');
}
function settings() {
  return '<div class="panel-stack">'+panel("Import worker evidence","Read your overnight shift without exposing your workstation.",'<div class="panel-body"><p class="settings-copy">From the NightGuard repository, list the shifts and export their recorded events. Select both files together using Import run.</p><div class="command"><code>node scripts/report.mjs &gt; shift-summary.jsonl</code><button class="button compact" data-action="copy-summary">Copy</button></div><p class="settings-copy">Replace RUN_ID below with the corresponding identifier from the summary.</p><div class="command"><code>node scripts/report.mjs RUN_ID &gt; shift-events.jsonl</code><button class="button compact" data-action="copy-events">Copy</button></div><button class="button primary" data-action="import">↑ Import run files</button><p class="settings-copy">Files remain in this browser session. The hosted dashboard cannot start or access the worker on your Mac. No file upload, credential collection or persistent browser storage is used.</p></div>')+
    panel("Workspace connection","Local scan API",'<div class="panel-body"><div class="quality-row"><div class="quality-name"><span class="integration-mark">⌁</span><div><h3>Loopback API</h3><p>Local Vite development server only</p></div></div>'+pill(online?"Available":"Not connected",online?"good":"")+'</div><p class="settings-copy">Follow the repository setup instructions to run the dashboard and API locally. The private API is not exposed to this hosted site. A local scan is not a six-hour autonomous run.</p><a href="https://github.com/shreyagour2105/nightguard" target="_blank" rel="noopener noreferrer" class="button">Open GitHub ↗</a> '+(local?'<button class="button" data-action="check-api">Check connection</button>':'')+'</div>')+
    panel("Loaded run data","Session controls",'<div class="panel-body"><p class="settings-copy">'+(data?html("Current run: "+data.id):"No run data is loaded.")+'</p>'+(runFiles.length>1?'<label class="muted" for="run-select">Choose imported run</label> <select class="filter-select" id="run-select">'+runFiles.map((r,i)=>'<option value="'+i+'" '+(r.id===data?.id?"selected":"")+'>'+html(r.id)+'</option>').join("")+'</select> ':'')+'<button class="button danger" data-action="clear" '+(!data?"disabled":"")+'>Clear loaded data</button></div>')+'</div>';
}
const renderers={overview,runs,findings,remediations,evidence,report,settings};
function render() {
  const hash=location.hash.slice(1);
  page=Object.hasOwn(routes,hash)?hash:"overview";
  $("crumb").textContent=routes[page][0];
  document.title="NightGuard — "+routes[page][0];
  for(const link of document.querySelectorAll(".nav-item")){
    if(link.dataset.page===page)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");
  }
  renderHeading();connection();$("content").innerHTML=renderers[page]();
  if(page==="findings"&&data){
    renderFindingTable();
    $("finding-search").addEventListener("input",e=>{query=e.target.value;renderFindingTable();});
    $("severity-filter").addEventListener("change",e=>{selectedSeverity=e.target.value;renderFindingTable();});
    $("source-filter").addEventListener("change",e=>{selectedSource=e.target.value;renderFindingTable();});
  }
  $("event-filter")?.addEventListener("change",e=>{eventFilter=e.target.value;$("events-table").innerHTML=eventTable(data.events,true);});
  $("run-select")?.addEventListener("change",e=>{data=runFiles[Number(e.target.value)];eventFilter="all";render();});
}
async function importFiles(files) {
  try {
    if(files.length>10||[...files].some(f=>f.size>15*1024*1024))throw Error("Choose at most 10 files, each under 15 MB.");
    const records=(await Promise.all([...files].map(async f=>parseRecords(await f.text())))).flat();
    if(records.length>20000)throw Error("The export has too many records; select a shorter event log.");
    if(records.length===1&&obj(records[0].scanResults)&&records[0].runId){
      data=fromApi(records[0]);data.source="Imported scan snapshot";runFiles=[];
    }else{
      runFiles=buildWorker(records);
      data=runFiles.find(r=>r.events.length)||runFiles[0];data.source="Imported worker reports";
    }
    query="";eventFilter="all";selectedSource="all";selectedSeverity="all";
    if(location.hash!=="#overview"){history.replaceState(null,"","#overview");}render();showNotice("Loaded "+(data.type==="worker"?runFiles.length+" run(s). Select other runs in Settings.":"a scan snapshot.")+" Files remain local to this browser.");
  }catch(e){showNotice("Import failed. "+(e instanceof SyntaxError?"Invalid JSON or JSONL.":trim(e.message,180)),true);}
  finally{$("run-file").value="";}
}
async function api(path,body) {
  if(!local)throw Error("Local API unavailable.");
  const opts={signal:AbortSignal.timeout(body?140000:3000),credentials:"same-origin",headers:{Accept:"application/json"}};
  if(body){opts.method="POST";opts.headers["Content-Type"]="application/json";opts.body=JSON.stringify(body);}
  const res=await fetch("/api/"+path,opts);
  if(!res.ok||!res.headers.get("content-type")?.includes("application/json"))throw Error("The local API did not return a valid response.");
  return res.json();
}
async function checkApi() {
  if(!local)return;
  try{online=(await api("health")).status==="ok";}catch{online=false;}
  render();
}
async function scanAction(action) {
  if(!online||busy)return;
  if(action==="stop"&&!window.confirm("Stop this local scan? This does not stop the overnight worker."))return;
  busy=true;clearNotice();render();
  try{
    const path={scan:"shift/start",refresh:"snapshot",stop:"emergency-stop"}[action];
    const result=await api(path,action==="scan"?{}:{runId:data.id});
    if(action==="stop"&&!result.scanResults){
      data.status=str(result.status)||"cancelled";data.phase=str(result.workflow)||"cancelled";
      data.last=str(result.updatedAt);data.raw.push(result);
    }else{data=fromApi(result);}
    runFiles=[];render();showNotice(action==="scan"?"Local scan loaded. This is not the overnight worker.":action==="stop"?"Local scan stopped.":"Local snapshot refreshed.");
  }catch(e){showNotice(trim(e.message,140),true);}
  finally{busy=false;render();}
}
function detail(title,description,raw) {
  $("dialog-title").textContent=title;
  $("dialog-content").replaceChildren();
  const p=document.createElement("p");p.className="muted";p.textContent=description;
  const label=document.createElement("h3");label.textContent="Recorded evidence";
  const pre=document.createElement("pre");pre.textContent=JSON.stringify(raw,null,2);
  $("dialog-content").append(p,label,pre);$("detail-dialog").showModal();
}
async function perform(action,el) {
  if(action==="import")$("run-file").click();
  else if(action==="guide")location.hash="settings";
  else if(action==="export")reportDownload();
  else if(["scan","refresh","stop"].includes(action))await scanAction(action);
  else if(action==="check-api")await checkApi();
  else if(action==="clear"){
    if(!window.confirm("Clear imported data from this browser session?"))return;
    data=null;runFiles=[];query="";selectedSeverity="all";selectedSource="all";eventFilter="all";render();showNotice("Loaded data cleared. Original files were not modified.");
  }else if(action==="finding"){
    const f=data?.findings[Number(el.dataset.index)];if(f)detail(f.name,f.source+" / "+f.severity,f.raw);
  }else if(action==="event"){
    const e=data?.events[Number(el.dataset.index)];if(e)detail(eventNames[e.kind]||e.kind,date(e.at)+" · "+describeEvent(e),e);
  }else if(action==="copy-summary"||action==="copy-events"){
    try {await navigator.clipboard.writeText(action==="copy-summary"?"node scripts/report.mjs > shift-summary.jsonl":"node scripts/report.mjs RUN_ID > shift-events.jsonl");showNotice("Command copied.");}catch{showNotice("Clipboard unavailable. Select and copy the command above.",true);}
  }
}
document.addEventListener("click",e=>{
  const button=e.target.closest("[data-action]");if(button){void perform(button.dataset.action,button);return;}
  if(e.target.closest(".nav-item")){$("sidebar").classList.remove("open");$("menu-btn").setAttribute("aria-expanded","false");}
});
$("import-btn").addEventListener("click",()=>$("run-file").click());
$("run-file").addEventListener("change",e=>{if(e.target.files.length)void importFiles(e.target.files);});
$("menu-btn").addEventListener("click",()=>{const expanded=$("sidebar").classList.toggle("open");$("menu-btn").setAttribute("aria-expanded",String(expanded));});
$("dialog-close").addEventListener("click",()=>$("detail-dialog").close());
window.addEventListener("hashchange",()=>{clearNotice();render();window.scrollTo(0,0);});
render();void checkApi();
