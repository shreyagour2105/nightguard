"use strict";
/* global local, $, obj, arr, num, str, html, fmt, date, duration, pill, metric, panel, phaseDefs, severityOrder, pipeline, integrationRows, eventTable, sevBadge, buildWorker, routes, showNotice, render:writable, perform:writable, data:writable, runFiles:writable, page:writable */
/* Hosted read-only workspace: repository and worker sources remain distinct. */
if (!local) {
  let repoSnapshot=window.NG_REPOSITORY_SNAPSHOT||{};
  let workspaceSource="Saved revision snapshot";
  let publishedRaw=null;
  let publicError="";
  let refreshing=false;
  let headVerified=false;
  let selectedRunId=null;
  let customFindings=[];
  const rootRepo="https://github.com/shreyagour2105/nightguard";
  const sonarUrl="https://sonarcloud.io/dashboard?id=shreyagour2105_nightguard";
  const ghApi="https://api.github.com/repos/shreyagour2105/nightguard";
  const workerUrl="https://raw.githubusercontent.com/shreyagour2105/nightguard/nightguard-evidence/evidence/dashboard.json";
  const isSha=x=>typeof x==="string"&&/^[a-f0-9]{40}$/i.test(x);
  const allowedGH=(url)=>typeof url==="string"&&url.startsWith(rootRepo+"/")?url:rootRepo;
  const sourceLink=(url)=>'<a class="text-link" href="'+html(url)+'" target="_blank" rel="noopener noreferrer">Open source ↗</a>';
  const verifiedGate=()=>headVerified&&repoSnapshot.gate?.status==="success"&&isSha(repoSnapshot.sha)&&repoSnapshot.gate.sha===repoSnapshot.sha;
  const isQualifiedShift=r=>r?.smoke===false&&r.phase==="complete"&&r.active>=21600000&&r.events.some(e=>e.kind==="complete");
  const preferredShift=runs=>runs.find(isQualifiedShift)||runs.find(r=>r.smoke===false)||runs[0];
  const activeRun=()=>data?.type==="worker"&&data.smoke===false;
  const currentRun=()=>activeRun()&&data.source==="Published worker evidence";
  const workerFresh=()=>publishedRaw&&Date.now()-Date.parse(publishedRaw.publishedAt)<300000;
  const runMode=()=>!data?"Waiting for worker sync":data.smoke?"Smoke test":data.workerVersion==="legacy-triage"?"Legacy triage worker":"Overnight worker";
  const runBadge=()=>!data?pill("Sync pending","warn"):data.status==="Completed"?pill("Completed","good"):pill(currentRun()?(workerFresh()?"Recent checkpoint":"Older checkpoint"):"Imported snapshot","warn");
  function applyPublished(payload) {
    if(!obj(payload)||payload.source!=="redacted-sqlite-worker"||!Array.isArray(payload.records)||payload.records.length>15000)return;
    if(publishedRaw&&Date.parse(payload.publishedAt)<Date.parse(publishedRaw.publishedAt))return;
    const records=payload.records;
    let built;
    try{built=buildWorker(records);}catch{return;}
    for(const run of built){
      const s=records.find(r=>obj(r)&&r.id===run.id&&num(r.activeMs)!==null);
      run.workerVersion=s?.workerVersion||"unknown";
      run.last=str(s?.lastRecordedAt)||run.last;
      run.source="Published worker evidence";
      if(run.phase==="complete")run.status="Completed";
      else if(run.events.some(e=>e.kind==="incomplete"))run.status="Incomplete";
      else run.status="Checkpoint recorded";
    }
    const chosen=built.find(r=>r.id===selectedRunId)||preferredShift(built);
    if(!data||data.source==="Published worker evidence"){
      data=chosen;runFiles=built;
    }
    publishedRaw=payload;
  }
  const currentVerifiedChecks=()=>Array.isArray(repoSnapshot.verifiedChecks)?repoSnapshot.verifiedChecks:[];
  function mergeSnapshot(next){
    if(!obj(next)||next.repository!=="shreyagour2105/nightguard")return;
    if(next.published)applyPublished(next.published);
    if(!isSha(next.sha))return;
    if(Date.parse(next.observedAt)<Date.parse(repoSnapshot.observedAt)){
      if(next.scan?.sha===repoSnapshot.sha&&Date.parse(next.scan.observedAt)>Date.parse(repoSnapshot.scan?.observedAt||"1970-01-01"))repoSnapshot.scan=next.scan;
      return;
    }
    const sameSha=next.sha===repoSnapshot.sha;
    headVerified=true;
    const merged={...repoSnapshot,...next};
    if(!isSha(next.sha))merged.sha=repoSnapshot.sha;
    if(!Array.isArray(next.workflows))merged.workflows=repoSnapshot.workflows;
    if(!Array.isArray(next.pulls))merged.pulls=repoSnapshot.pulls;
    if(sameSha&&!next.gate)merged.gate=repoSnapshot.gate;
    if(sameSha&&!next.verifiedChecks?.length)merged.verifiedChecks=repoSnapshot.verifiedChecks;
    if(sameSha&&!next.deployment)merged.deployment=repoSnapshot.deployment;
    if(!sameSha){merged.verifiedChecks=next.verifiedChecks||[];merged.deployment=next.deployment||null;}
    if(!next.scan&&sameSha)merged.scan=repoSnapshot.scan;
    if(!sameSha&&!next.scan)merged.scan=null;
    repoSnapshot=merged;
  }
  async function safeJson(url,options={}){
    const response=await fetch(url,{...options,signal:AbortSignal.timeout(42000),cache:"no-cache",credentials:"omit"});
    if(!response.ok||!response.headers.get("content-type")?.match(/json|text\/plain/i))throw Error("Source unavailable");
    return response.json();
  }
  async function directGitHub(){
    const safe=async(p)=>{try{return await safeJson(ghApi+p,{headers:{Accept:"application/vnd.github+json"}})}catch{return null;}};
    const [head,actions,pulls]=await Promise.all([safe("/git/ref/heads/main"),safe("/actions/runs?per_page=12"),safe("/pulls?state=open&per_page=20")]);
    if(!head&&!actions&&!pulls)return null;
    const sha=str(head?.object?.sha);
    let gate=null;
    if(isSha(sha)){
      const checks=await safe("/commits/"+sha+"/check-runs?app_id=12526&filter=latest");
      const match=arr(checks?.check_runs).filter(c=>c.app?.id===12526&&c.app?.slug==="sonarqubecloud"&&c.head_sha===sha&&c.name==="SonarCloud Code Analysis"&&str(c.details_url).startsWith(sonarUrl)&&!str(c.details_url).includes("pullRequest=")).sort((a,b)=>b.id-a.id)[0];
      if(match)gate={status:match.status==="completed"?str(match.conclusion):"pending",sha,url:sonarUrl,source:"SonarQube Cloud GitHub App"};
    }
    return {repository:"shreyagour2105/nightguard",observedAt:new Date().toISOString(),sha,gate,workflows:actions?arr(actions.workflow_runs).filter(x=>Number.isSafeInteger(x.id)).map(x=>({id:x.id,name:str(x.name),branch:str(x.head_branch),sha:str(x.head_sha),status:str(x.status),conclusion:str(x.conclusion),createdAt:str(x.created_at),url:rootRepo+"/actions/runs/"+x.id})):null,pulls:pulls?arr(pulls).filter(x=>Number.isSafeInteger(x.number)).map(x=>({number:x.number,title:str(x.title),state:str(x.state),draft:!!x.draft,updatedAt:str(x.updated_at),head:str(x.head?.ref),base:str(x.base?.ref),url:rootRepo+"/pull/"+x.number})):null};
  }
  async function refreshWorkspace(){
    if(refreshing)return;
    refreshing=true;$("import-btn").disabled=true;
    publicError="";
    let metaOK=false;
    try{
      const workerTask=safeJson(workerUrl+"?t="+Date.now()).then(payload=>{applyPublished(payload);renderHosted();}).catch(()=>{});
      const metaTask=safeJson("/api/dashboard?view=checks").then(endpoint=>{
        if(endpoint?.version===1&&isSha(endpoint.sha)){
          mergeSnapshot(endpoint);metaOK=true;workspaceSource="Live repository sources";renderHosted();
        }
      }).catch(()=>{});
      const fullTask=safeJson("/api/dashboard").catch(()=>null);
      await metaTask;
      const endpoint=await fullTask;
      if(endpoint?.version===1&&isSha(endpoint.sha)){
        mergeSnapshot(endpoint);workspaceSource="Live repository sources";
      }else if(!metaOK){
        const direct=await directGitHub();
        if(isSha(direct?.sha)){mergeSnapshot(direct);workspaceSource="Live GitHub data";}
        else{headVerified=false;workspaceSource="Saved snapshot · source unavailable";publicError="Live repository verification is unavailable. Saved results are labelled as historical.";}
      }
      await workerTask;
      if(!publishedRaw)publicError="Worker publishing has not been detected yet.";
      else if(Date.now()-Date.parse(publishedRaw.publishedAt)>300000&&data?.status!=="Completed")publicError="Worker publication is older than five minutes. The last checkpoint is shown without extrapolation.";
    }finally{
      refreshing=false;$("import-btn").disabled=false;renderHosted();
    }
  }
  function ciLabel(){
    const run=arr(repoSnapshot.workflows).find(r=>r.sha===repoSnapshot.sha&&r.branch==="main");
    if(!run)return "No workflow verdict";
    if(run.status!=="completed")return "CI "+(run.status||"pending").replaceAll("_"," ");
    if(run.conclusion==="success")return "CI passed";
    if(verifiedGate()&&repoSnapshot.deployment?.state==="failure")return "Deploy step failed";
    return "CI "+(run.conclusion||"unknown");
  }
  function gateLabel(){const s=repoSnapshot.gate?.status;const match=repoSnapshot.gate?.sha===repoSnapshot.sha;if(!match)return "Awaiting verdict";if(!headVerified)return s==="success"?"Last pass":s==="failure"?"Last failure":"Unverified";return verifiedGate()?"Passed":s==="failure"?"Failed":s==="pending"?"Pending":s==="cancelled"?"Cancelled":"Awaiting verdict";}
  function auditHistory(){
    return arr(data?.events).filter(e=>e.kind==="audit"&&num(e.counts?.total)!==null);
  }
  function auditTrend(){
    const audits=auditHistory();
    if(!audits.length)return panel("Audit history","Recorded npm audit snapshots",'<div class="panel-body"><p class="muted">No numeric dependency audit observations have been published for this run.</p></div>');
    const first=audits[0],latest=audits.at(-1),peak=Math.max(1,...audits.map(e=>e.counts.total));
    const visible=audits.length>48?[first,...audits.slice(-47)]:audits;
    const bars=visible.map(e=>'<div class="trend-column" title="'+html(date(e.at)+" · "+e.counts.total+" reported")+'"><span class="trend-value">'+(e.counts.total?html(e.counts.total):"")+'</span><span class="trend-bar '+(e.counts.total?"has-findings":"clear")+'" style="--bar:'+Math.max(4,Math.min(100,Math.round(e.counts.total/peak*100)))+'%"></span></div>').join("");
    return panel("Dependency risk over time",audits.length+" recorded audit observations",'<div class="panel-body"><div class="trend-summary"><div><small>First audit</small><strong>'+html(first.counts.total)+'</strong><span>'+html(date(first.at))+'</span></div><span class="trend-arrow">→</span><div><small>Latest audit</small><strong class="'+(latest.counts.total?"":"positive-text")+'">'+html(latest.counts.total)+'</strong><span>'+html(date(latest.at))+'</span></div><div class="trend-coverage"><small>Independent OSV coverage</small><strong>'+html(repoSnapshot.scan?repoSnapshot.scan.packagesChecked+" / "+repoSnapshot.scan.totalPackages:"—")+'</strong><span>Unique locked package versions</span></div></div><div class="trend-chart" aria-label="'+html("First audit "+first.counts.total+", latest audit "+latest.counts.total+", "+audits.length+" observations")+'" role="img">'+bars+'</div><div class="trend-axis"><span>'+html(date(first.at))+'</span><span>'+html(date(latest.at))+'</span></div><div class="initial-severities">'+severityOrder.map(s=>'<span class="severity-tag '+s+'">'+html(s)+' '+html(fmt(num(first.counts[s==="medium"?"moderate":s]??first.counts[s])))+'</span>').join("")+'</div><p class="muted">Counts are observations, not verified fixes. The publisher does not expose private advisory identities or proof linking the reduction to an agent.</p><details class="audit-details"><summary>Inspect recorded audit observations</summary>'+eventTable(audits)+'</details></div>','<a class="text-link" href="#findings">Findings ↗</a>');
  }
  function readinessItems(){
    const production=preferredShift(runFiles.filter(r=>r.smoke===false));
    const complete=isQualifiedShift(production);
    const completedRuns=runFiles.filter(r=>r.phase==="complete"&&r.events.some(e=>e.kind==="complete"));
    const hasRecovery=r=>r.events.some((e,i)=>e.kind==="recovered"&&r.events.slice(0,i).some(x=>x.kind==="audit")&&r.events.slice(i+1).some(x=>x.kind==="inference"));
    const recoveryRun=completedRuns.find(hasRecovery);
    const rolesIn=r=>new Set(r.events.filter(e=>e.kind==="inference").map(e=>e.role));
    const teamRun=completedRuns.find(r=>["scout","remediator","gatekeeper"].every(role=>rolesIn(r).has(role)));
    const proposals=completedRuns.some(r=>r.events.some(e=>e.kind==="proposal"));
    const tirion=repoSnapshot.tirionReceipt;
    return [
      ["Six-hour unattended shift",complete?"Recorded complete":production?duration(production.active)+" recorded":"No production run",complete?"good":"warn","#runs"],
      ["Main SonarQube quality gate",gateLabel(),verifiedGate()?"good":headVerified&&repoSnapshot.gate?.status==="failure"?"bad":"warn",sonarUrl],
      ["Pull-the-plug recovery",recoveryRun?(recoveryRun.smoke?"Separate smoke test resumed and completed":"Production run resumed and completed"):"No completed recovery record",recoveryRun?"good":"warn","#runs"],
      ["Multi-agent execution",teamRun?(teamRun.smoke?"3 roles recorded in separate short test; not six hours":"3 distinct response roles recorded"):complete?"Six-hour shift used legacy triage; three-role test pending":"Three-role execution pending",teamRun?"good":"warn","#runs"],
      ["Tirion coding evidence",tirion?"Session reported complete · code published in PR #11":proposals?"Proposal event recorded; inspect source":"Separate coding session evidence required",tirion?"good":"warn",tirion?rootRepo+"/pull/11":"#remediations"]
    ];
  }
  function judgePanel(){
    return panel("Submission evidence","What can be demonstrated from the current records",'<div class="panel-body submission-list">'+readinessItems().map(([title,status,tone,url])=>'<a class="submission-row" href="'+html(url)+'"><span class="submission-icon '+tone+'">'+(tone==="good"?"✓":"!")+'</span><span><strong>'+html(title)+'</strong><small>'+html(status)+'</small></span><span class="submission-arrow">↗</span></a>').join("")+'</div>','<a class="text-link" href="#evidence">Evidence ↗</a>');
  }
  function heroHosted(){
    const active=num(data?.active),pct=active===null?0:Math.min(100,Math.round(active/21600000*100));
    const state=data?(data.status==="Completed"?"Shift complete":"Shift evidence received"):"Repository connected";
    return '<section class="shift-hero"><div class="hero-copy"><span class="hero-state"><span class="hero-dot"></span>'+html(state)+'</span><h2>Security that works<br>the night shift.</h2><p>'+html(data?fmt(data.cycles)+" recorded cycles · "+fmt(data.failures)+" recorded failures. "+(activeRun()&&data.active>=21600000?"Six-hour runtime target recorded.":activeRun()?"Run progress is measured from persisted checkpoints.":"Smoke or imported evidence."):"Your repository checks, findings and reviewer queue are ready. Connect the worker once to stream redacted overnight checkpoints.")+'</p><div class="hero-actions"><a class="button primary" href="'+(data?"#runs":"#settings")+'">'+(data?"Inspect shift":"Connect worker")+' ↗</a><a class="button hero-secondary" href="#report">Morning report →</a></div></div><div class="hero-run"><div class="progress-orbit" style="--progress:'+pct+'%" role="img" aria-label="'+html(active===null?"No worker data":pct+" percent of six-hour target")+'"><div class="progress-center"><span class="orbit-kicker">ACTIVE RUNTIME</span><strong>'+html(duration(active))+'</strong><span>of 6h target</span></div></div><span class="hero-foot">'+html(data?date(data.last):"Worker sync pending")+'</span></div></section>';
  }
  function checksPanel(){
    const checks=currentVerifiedChecks();
    const items=checks.length?checks:[{name:"Sonar quality gate",result:verifiedGate()?"success":repoSnapshot.gate?.status||"unavailable"}];
    return panel("Release readiness","Commit-specific checks for main",'<div class="panel-body"><div class="check-strip"><div><span>Main revision</span><strong class="mono">'+html(str(repoSnapshot.sha).slice(0,12)||"Unavailable")+'</strong></div><a href="'+sonarUrl+'" target="_blank" rel="noopener noreferrer">'+pill("Sonar · "+gateLabel(),verifiedGate()?"good":headVerified&&repoSnapshot.gate?.status==="failure"?"bad":"warn")+'</a></div><div class="check-grid">'+items.map(c=>'<div class="check-item"><span class="check-icon '+(c.result==="success"?"passed":c.result==="failure"?"failed":"")+'">'+(c.result==="success"?"✓":c.result==="failure"?"×":"·")+'</span><div><strong>'+html(c.name)+'</strong><small>'+html(c.result==="success"?"Passed":c.result||"Unavailable")+'</small></div></div>').join("")+'</div><div class="readiness-note">'+html(ciLabel())+' · <a class="text-link" href="'+rootRepo+'/actions" target="_blank" rel="noopener noreferrer">View GitHub Actions ↗</a></div></div>');
  }
  function workerStatusPanel(){
    const content=data?'<div class="panel-body"><div class="check-strip"><div><span>Selected shift</span><strong>'+html(runMode())+'</strong></div>'+runBadge()+'</div>'+pipeline().replace('<div class="panel-body">','<div class="nested-panel">')+'<p class="muted">'+html(data.workerVersion==="legacy-triage"?"This earlier worker completed a triage inference per cycle. It is not evidence of the newer Scout/Remediator/Gatekeeper team.":"Published fields exclude private prompts, responses and diffs.")+'</p></div>':'<div class="panel-body"><div class="connect-inline"><span class="tool-icon">Ω</span><div><h3>Connect your overnight worker</h3><p>Synchronize the current SQLite database without stopping the worker or uploading its private contents.</p></div><a class="button" href="#settings">Setup ↗</a></div><div class="workflow-preview">'+phaseDefs.map(([,title,desc,icon])=>'<div><span class="phase-icon">'+icon+'</span><strong>'+title+'</strong><small>'+desc+'</small></div>').join("")+'</div><p class="muted">This is the workflow design, not a claim of completed agent steps.</p></div>';
    return panel("Worker checkpoints","Omega execution evidence",content,'<a class="text-link" href="#runs">Run history ↗</a>');
  }
  function workflowTable(){
    const rows=arr(repoSnapshot.workflows);
    if(!rows.length)return '<div class="panel-body"><p class="muted">GitHub Actions list is unavailable. <a href="'+rootRepo+'/actions" class="text-link" target="_blank" rel="noopener noreferrer">Open Actions ↗</a></p></div>';
    return '<div class="table-scroll"><table><thead><tr><th>Workflow</th><th>Branch / revision</th><th>Status</th><th>Source</th></tr></thead><tbody>'+rows.map(r=>'<tr><td><strong>'+html(r.name||"Workflow")+'</strong><small>#'+html(r.id)+'</small></td><td>'+html(r.branch||"—")+'<small class="mono">'+html(str(r.sha).slice(0,10))+'</small></td><td>'+pill(r.status==="completed"?r.conclusion||"Completed":r.status,r.conclusion==="success"?"good":r.conclusion==="failure"?"bad":"warn")+'</td><td>'+sourceLink(allowedGH(r.url))+'</td></tr>').join("")+'</tbody></table></div>';
  }
  function reviewTable(){
    const rows=arr(repoSnapshot.pulls);
    if(!rows.length)return '<div class="panel-body"><p class="muted">No open pull requests in the available GitHub data.</p><a class="text-link" href="'+rootRepo+'/pulls" target="_blank" rel="noopener noreferrer">Open pull requests ↗</a></div>';
    return '<div class="review-grid">'+rows.map(r=>'<article class="review-card"><div class="review-head"><span class="review-icon">⑂</span><div><h3>'+html(r.title)+'</h3><p>#'+html(r.number)+(r.head?" · "+html(r.head):"")+'</p></div>'+pill(r.draft?"Draft":"Open","warn")+'</div><div class="review-footer"><span>Human review required</span><a href="'+html(allowedGH(r.url))+'" target="_blank" rel="noopener noreferrer" class="button">Review PR ↗</a></div></article>').join("")+'</div>';
  }
  function hostedOverview(){
    return heroHosted()+'<div class="section-heading"><h2>Shift at a glance</h2><span>'+html(workspaceSource)+'</span></div><div class="metrics">'+metric("Active runtime",duration(data?.active),data?"Recorded active time":"6-hour target","◷")+metric("Agent cycles",fmt(data?.cycles),data?fmt(data.failures)+" recorded failures":"Worker checkpoint","≋")+metric("Dependency findings",fmt(data?.counts?.total??repoSnapshot.scan?.total),data?.counts?(auditHistory().length?"First audit: "+auditHistory()[0].counts.total+" reported":"Latest worker audit"):repoSnapshot.scan?"OSV scan":"See security findings","◇")+metric("Quality gate",gateLabel(),verifiedGate()?"Latest inspected revision":"SonarQube Cloud",verifiedGate()?"✓":"!")+'</div>'+auditTrend()+'<div class="split top-gap">'+checksPanel()+workerStatusPanel()+'</div><div class="top-gap">'+judgePanel()+'</div><div class="top-gap">'+panel("Review queue","Open pull requests from GitHub; not automatically attributed to agents",reviewTable(),'<a class="text-link" href="#remediations">Review all ↗</a>')+'</div><div class="section-heading toolchain-heading"><h2>Integrated toolchain</h2><a class="text-link" href="#evidence">Inspect evidence ↗</a></div>'+integrationRows();
  }
  function hostedRuns(){
    const runs=runFiles.length?runFiles:data?[data]:[];
    const workerRows=runs.length?'<div class="table-scroll"><table><thead><tr><th>Run</th><th>Duration</th><th>Cycles</th><th>Failures</th><th>State</th></tr></thead><tbody>'+runs.map((r,i)=>'<tr><td><strong>'+html(r.smoke?"Smoke test":r.workerVersion==="legacy-triage"?"Legacy triage shift":"Overnight worker")+'</strong><small class="mono">'+html(r.id)+'</small><button class="text-link" data-action="choose-workrun" data-index="'+i+'">Inspect ↗</button></td><td class="mono">'+html(duration(r.active))+'</td><td>'+html(fmt(r.cycles))+'</td><td>'+html(fmt(r.failures))+'</td><td>'+pill(r.status,r.status==="Completed"?"good":"warn")+'</td></tr>').join("")+'</tbody></table></div>':'<div class="panel-body"><div class="connect-inline"><span class="tool-icon">Ω</span><div><h3>Worker connection</h3><p>One-time setup streams actual run checkpoints from your local database. No file imports needed.</p></div><a href="#settings" class="button">Connect ↗</a></div></div>';
    return panel("Autonomous shift history","Worker records are distinct from CI jobs",workerRows)+(data?'<div class="split top-gap">'+workerStatusPanel()+panel("Recovery inspector","Recorded restarts and checkpoint progress",'<div class="panel-body recovery-inspector"><div class="recovery-count">'+html(data.events.filter(e=>e.kind==="recovered").length)+'</div><p>Recorded recovery events</p><p class="muted">Stop/restart evidence is only counted when the worker writes a recovery event.</p><a href="#evidence" class="text-link">Inspect event ledger ↗</a></div>')+'</div>'+panel("Agent activity","Recorded event timeline",eventTable(data.events)):'')+'<div class="top-gap">'+panel("GitHub workflow history","CI/CD execution — not six-hour worker runtime",workflowTable())+'</div>';
  }
  function hostedFindings(){
    const scan=repoSnapshot.scan;
    customFindings=arr(scan?.findings).filter(obj);
    const workerCounts=data?.counts;
    const workerBlock=workerCounts?'<div class="panel-body"><div class="severity-tiles">'+severityOrder.map(s=>'<div class="severity-tile"><span class="severity-tag '+s+'">'+s+'</span><strong>'+html(fmt(workerCounts[s]))+'</strong></div>').join("")+'</div><p class="muted">Worker audit: '+html(fmt(workerCounts.total))+' total. Redacted publication includes aggregate counts, not private finding content.</p></div>':'<div class="panel-body"><p class="muted">Worker audit counts will appear automatically after synchronization.</p></div>';
    const auditPassed=currentVerifiedChecks().some(c=>c.name==="Audit"&&c.result==="success");
    const auditStatus=auditPassed?"npm audit passed for main "+str(repoSnapshot.sha).slice(0,7):"npm audit result unavailable";
    const scanDetails=scan?'<div class="callout">OSV checked '+html(scan.packagesChecked)+' of '+html(scan.totalPackages)+' unique locked package versions · '+html(scan.total)+' advisory matches'+(scan.partial?" · partial result":"")+'. This is an independent public repository scan, not an agent action.</div><div class="toolbar"><input id="public-finding-search" class="filter-input" type="search" aria-label="Search package or advisory" placeholder="Search package or advisory"><select id="public-severity" class="filter-select" aria-label="Severity"><option value="all">All severities</option>'+["critical","high","medium","low","unknown"].map(s=>'<option value="'+s+'">'+s+'</option>').join("")+'</select></div><div id="public-finding-table"></div>':'<div class="panel-body"><div class="connect-inline"><span class="tool-icon">◇</span><div><h3>'+html(auditStatus)+'</h3><p>Independent OSV scan data is '+(refreshing?"loading":"not available from the public advisory service yet")+'. A passing command is not a count of vulnerabilities.</p></div><a class="button" href="'+rootRepo+'/actions" target="_blank" rel="noopener noreferrer">Audit logs ↗</a></div></div>';
    return auditTrend()+'<div class="split top-gap">'+panel("Dependency audit","Actual worker severity counts",workerBlock)+panel("Quality gate","SonarQube code quality & security",'<div class="panel-body"><div class="gate-display"><strong>'+html(gateLabel())+'</strong>'+pill(verifiedGate()?"Main revision checked":headVerified?"Current verdict":"Saved verdict",verifiedGate()?"good":headVerified&&repoSnapshot.gate?.status==="failure"?"bad":"warn")+'</div><p class="muted">'+html(repoSnapshot.gate?.source||"Quality gate status unavailable")+'</p><a class="button" href="'+sonarUrl+'" target="_blank" rel="noopener noreferrer">View SonarQube issues ↗</a></div>')+'</div>'+panel("Public dependency advisories","OSV matches against the repository lockfile",scanDetails);
  }
  function drawPublicFindings(){
    const table=$("public-finding-table");if(!table)return;
    const q=str($("public-finding-search")?.value).toLowerCase(),sev=$("public-severity")?.value||"all";
    const rows=customFindings.filter(f=>(sev==="all"||f.severity===sev)&&[f.name,f.id,f.summary].some(x=>str(x).toLowerCase().includes(q)));
    table.innerHTML=rows.length?'<div class="table-scroll"><table><thead><tr><th>Dependency</th><th>Advisory</th><th>Severity</th><th>Source</th></tr></thead><tbody>'+rows.map(f=>'<tr><td><strong>'+html(f.name)+'</strong><small>'+html(f.version)+'</small></td><td><strong>'+html(f.id)+'</strong><small>'+html(f.summary)+'</small></td><td>'+(f.severity==="unknown"?pill("Unrated"):sevBadge(f.severity))+'</td><td><a class="text-link" href="https://osv.dev/vulnerability/'+encodeURIComponent(str(f.id))+'" target="_blank" rel="noopener noreferrer">Advisory ↗</a></td></tr>').join("")+'</tbody></table></div>':'<div class="panel-body"><p class="muted">'+(customFindings.length?"No matches for these filters.":repoSnapshot.scan?.partial?"No returned matches; scan partial.":"No advisory matches in this recorded OSV result.")+'</p></div>';
  }
  function hostedRemediations(){
    const decisions=arr(data?.events).filter(e=>e.kind==="proposal"||e.kind==="inference"&&["remediator","gatekeeper","legacy-triage"].includes(e.role));
    return '<div class="callout">No automatic merges. Review changes, inspect test output and confirm the exact-revision quality gate before approval.</div>'+panel("Pull request review","Real open GitHub changes, pending human review",reviewTable())+'<div class="top-gap">'+panel("Agent decision log","Redacted recommendations and proposal events",decisions.length?eventTable(decisions):'<div class="panel-body"><p class="muted">Agent decision evidence appears here as the worker publishes checkpoints. A triage response is advisory, not a patch.</p><a class="text-link" href="#runs">View worker activity ↗</a></div>')+'</div>';
  }
  function hostedEvidence(){
    const receipts=[
      ["GitHub","Repository revision and workflows",repoSnapshot.observedAt,rootRepo+"/actions"],
      ["SonarQube","Quality gate · "+gateLabel(),repoSnapshot.gate?.observedAt||repoSnapshot.observedAt,sonarUrl],
      ["OSV",repoSnapshot.scan?repoSnapshot.scan.total+" advisory matches":"No scan response recorded",repoSnapshot.scan?.observedAt,"https://osv.dev/"],
      ["Omega",publishedRaw?"Redacted SQLite worker checkpoints":"Worker publishing pending",publishedRaw?.publishedAt,rootRepo+"/tree/nightguard-evidence"],
      ...(repoSnapshot.tirionReceipt?[["Tirion","Participant-reported coding session; published read-only evidence validator",repoSnapshot.tirionReceipt.createdAt,rootRepo+"/pull/11"]]:[])
    ];
    return judgePanel()+'<div class="top-gap"></div>'+panel("Source receipts","Every metric has a source and timestamp",'<div class="table-scroll"><table><thead><tr><th>Source</th><th>Evidence</th><th>Observed</th><th>Inspect</th></tr></thead><tbody>'+receipts.map(([name,desc,at,url])=>'<tr><td><strong>'+name+'</strong></td><td>'+html(desc)+'</td><td>'+html(date(at))+'</td><td>'+sourceLink(url)+'</td></tr>').join("")+'</tbody></table></div>','<button class="button" data-action="export-public">Export receipts ↓</button>')+'<div class="top-gap">'+panel("Worker event ledger","Recorded event types; private model text and diffs are excluded",data?eventTable(data.events):'<div class="panel-body"><p class="muted">No synchronized worker events yet. Repository receipts above remain available.</p></div>')+'</div>';
  }
  function reportMarkdown(){
    const six=activeRun()&&data.active>=21600000&&data.status==="Completed";
    return "# NightGuard morning report\n\nObserved: "+(repoSnapshot.observedAt||"Unavailable")+"\nRepository: "+rootRepo+"\nMain revision: "+(repoSnapshot.sha||"Unavailable")+"\n\n## Repository readiness\n- SonarQube quality gate: "+gateLabel()+"\n- "+ciLabel()+"\n- Open PRs: "+arr(repoSnapshot.pulls).length+"\n\n## Overnight worker\n- Runtime: "+duration(data?.active)+"\n- Completed cycles: "+fmt(data?.cycles)+"\n- Failures: "+fmt(data?.failures)+"\n- Worker type: "+runMode()+"\n- Initial audit findings: "+fmt(auditHistory()[0]?.counts?.total)+"\n- Latest audit findings: "+fmt(data?.counts?.total)+"\n- Recovery events recorded: "+(data?data.events.filter(e=>e.kind==="recovered").length:"Not available")+"\n- Six-hour completion: "+(six?"Reported by worker records":"Not established")+"\n\n## Tirion coding evidence\n"+(repoSnapshot.tirionReceipt?"Participant-reported successful coding session; published code: "+rootRepo+"/pull/11":"Not recorded")+"\n\n## Review next\n"+arr(repoSnapshot.pulls).map(p=>"- Review #"+p.number+": "+p.title+" ("+allowedGH(p.url)+")").join("\n")+"\n\nConfirm full worker logs and hackathon eligibility separately. A snapshot does not independently attest authenticity.\n";
  }
  function hostedReport(){
    return '<div class="report-hero"><div><p class="eyebrow">MORNING BRIEFING</p><h2>Your engineering handoff.</h2><p>Actual repository checks and the latest worker checkpoint in one exportable report.</p></div><div class="heading-actions"><button class="button primary" data-action="download-report">Download report ↓</button><button class="button" data-action="copy-report">Copy report</button></div></div><div class="metrics">'+metric("SonarQube",gateLabel(),verifiedGate()?"Main revision":"Quality gate","✓")+metric("Worker runtime",duration(data?.active),runMode(),"◷")+metric("Agent cycles",fmt(data?.cycles),"Recorded","≋")+metric("Review queue",arr(repoSnapshot.pulls).length,"Open pull requests","↗")+'</div>'+panel("Morning report","Generated from available sources",'<div class="panel-body report-body"><div class="briefing-grid"><article><h3>What happened</h3><p>'+html(fmt(data?.cycles))+' recorded cycles and '+html(fmt(data?.failures))+' recorded failures. First audit: '+html(fmt(auditHistory()[0]?.counts?.total))+'; latest audit: '+html(fmt(data?.counts?.total))+'.</p></article><article><h3>What needs attention</h3><p>'+html(verifiedGate()?'The exact-revision SonarQube gate passed.':'Review the current SonarQube verdict before merging.')+' '+html(arr(repoSnapshot.pulls).length)+' open GitHub pull requests await review.</p></article></div><details class="audit-details"><summary>View exportable report text</summary><pre class="report-text">'+html(reportMarkdown())+'</pre></details></div>')+ '<div class="top-gap">'+panel("Next actions","Human review and operational evidence",reviewTable())+'</div>';
  }
  const setupCommand='cd ~/Projects/nightguard\ngit fetch origin feat/nightguard-console\ngit show FETCH_HEAD:scripts/publish-dashboard.mjs > /tmp/nightguard-publish-dashboard.mjs\nnode /tmp/nightguard-publish-dashboard.mjs\nnohup node /tmp/nightguard-publish-dashboard.mjs --publish --watch > runs/dashboard-sync.log 2>&1 < /dev/null &';
  function hostedSettings(){
    return panel("Repository connection","Public read-only sources",'<div class="panel-body"><div class="connection-overview"><div><span class="tool-icon">⑂</span><h3>shreyagour2105/nightguard</h3><p>'+html(workspaceSource)+'</p></div>'+pill("Repository linked","good")+'</div><div class="quality-row"><div><h3>SonarQube Cloud</h3><p>Official quality gate for the main revision</p></div><a href="'+sonarUrl+'" class="button" target="_blank" rel="noopener noreferrer">View gate ↗</a></div><div class="quality-row"><div><h3>Worker checkpoint sync</h3><p>'+html(publishedRaw?"Last publication: "+date(publishedRaw.publishedAt):"Connect once; the worker stays on your Mac.")+'</p></div>'+pill(publishedRaw?"Evidence received":"Setup required",publishedRaw?"good":"warn")+'</div></div>')+'<div class="top-gap">'+panel("Connect your existing worker","Read-only SQLite publisher — no branch checkout required",'<div class="panel-body"><p class="settings-copy">Run this inside the NightGuard folder while the worker continues. The first node command is a dry run. The final command explicitly opts into public, redacted checkpoint publication every two minutes.</p><div class="command"><code>'+html(setupCommand)+'</code><button class="button compact" data-action="copy-setup">Copy</button></div><p class="settings-copy">Only allowlisted run IDs, counts, timestamps and event types are published on the dedicated evidence branch. Private prompts, responses, diffs, tokens and the SQLite database remain on your machine.</p><button class="button primary" data-action="reload-public">Refresh connection ↻</button></div>')+'</div><div class="top-gap">'+panel("Offline evidence inspection","Optional fallback only",'<div class="panel-body"><p class="settings-copy">If your worker is offline, inspect genuine exported records in this browser without publishing them.</p><button class="button" data-action="import">Inspect local report files</button></div>')+'</div>';
  }
  const hostedPages={overview:hostedOverview,runs:hostedRuns,findings:hostedFindings,remediations:hostedRemediations,evidence:hostedEvidence,report:hostedReport,settings:hostedSettings};
  function renderHosted(){
    page=Object.hasOwn(hostedPages,location.hash.slice(1))?location.hash.slice(1):"overview";
    $("crumb").textContent=routes[page][0];document.title="NightGuard — "+routes[page][0];
    for(const link of document.querySelectorAll(".nav-item")){if(link.dataset.page===page)link.setAttribute("aria-current","page");else link.removeAttribute("aria-current");}
    $("page-heading").innerHTML='<div class="page-head"><div><h1>'+html(routes[page][0])+'</h1><p>'+html(routes[page][1])+'</p></div><div class="heading-actions"><button class="button" data-action="reload-public" '+(refreshing?"disabled":"")+'>↻ '+(refreshing?"Refreshing":"Refresh evidence")+'</button></div></div>';
    $("top-status").textContent=workspaceSource;
    $("top-dot").className="status-dot "+(headVerified?"good":"warn");
    $("side-status").textContent=data?(data.status==="Completed"?"Worker completion recorded":workerFresh()?"Recent worker checkpoint":"Last known worker checkpoint"):"Repository connected";
    $("side-subtitle").textContent=data?duration(data.active)+" · "+fmt(data.cycles)+" cycles":"Worker sync available";
    $("side-dot").className="status-dot "+(data&&(workerFresh()||data.status==="Completed")?"good":"warn");
    $("nav-findings").textContent=fmt(data?.counts?.total??repoSnapshot.scan?.total);
    $("content").innerHTML=(headVerified?"":'<div class="callout source-warning">Repository checks are a saved snapshot until the current main revision is verified. <a href="#evidence">Inspect sources ↗</a></div>')+hostedPages[page]();
    if(page==="findings"){drawPublicFindings();$("public-finding-search")?.addEventListener("input",drawPublicFindings);$("public-severity")?.addEventListener("change",drawPublicFindings);}
  }
  const originalPerform=perform;
  function download(name,body,type){
    const url=URL.createObjectURL(new Blob([body],{type}));
    const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function publicPerform(action,el){
    if(action==="reload-public"){await refreshWorkspace();showNotice(publicError||"Workspace sources refreshed.");}
    else if(action==="choose-workrun"){data=runFiles[Number(el.dataset.index)]||data;selectedRunId=data?.id;renderHosted();}
    else if(action==="export-public"){const content={repository:repoSnapshot,worker:publishedRaw};const body=JSON.stringify(content,null,2);const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(body));download("nightguard-evidence.json",JSON.stringify({sha256:[...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,"0")).join(""),content},null,2),"application/json");}
    else if(action==="download-report")download("nightguard-morning-report.md",reportMarkdown(),"text/markdown");
    else if(action==="copy-report"||action==="copy-setup"){try{await navigator.clipboard.writeText(action==="copy-report"?reportMarkdown():setupCommand);showNotice("Copied.");}catch{showNotice("Clipboard unavailable. Select the text and copy manually.",true);}}
    else await originalPerform(action,el);
  }
  // Replace the hosted renderer while preserving local development behavior and optional imports.
  if(render!==renderHosted)render=renderHosted;
  perform=publicPerform;
  const oldImport=$("import-btn");
  const refreshButton=oldImport.cloneNode(true);oldImport.replaceWith(refreshButton);
  refreshButton.addEventListener("click",()=>void refreshWorkspace());
  if(repoSnapshot.published)applyPublished(repoSnapshot.published);
  renderHosted();
  void refreshWorkspace();
  setInterval(()=>{if(!document.hidden)void refreshWorkspace();},120000);
}
