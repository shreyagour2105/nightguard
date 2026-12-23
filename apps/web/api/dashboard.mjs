const repository="shreyagour2105/nightguard";
const gh="https://api.github.com/repos/"+repository;
const raw="https://raw.githubusercontent.com/"+repository;
const sonar="https://sonarcloud.io/dashboard?id=shreyagour2105_nightguard";
const headers={Accept:"application/vnd.github+json","User-Agent":"NightGuard-public-dashboard","X-GitHub-Api-Version":"2022-11-28"};
const string=v=>typeof v==="string"?v.slice(0,300):"";
const list=v=>Array.isArray(v)?v:[];
async function get(url,options={}){
 const res=await fetch(url,{...options,signal:AbortSignal.timeout(9000),redirect:"error"});
 if(res.status===404)return null;
 if(!res.ok)throw Error("Upstream unavailable: "+res.status);
 return res.json();
}
async function safe(fn){try{return await fn();}catch{return null;}}
function git(path){return get(gh+path,{headers});}
async function workerSnapshot(){
 const ref=await safe(()=>git("/git/ref/heads/nightguard-evidence"));
 const sha=ref?.object?.sha;
 if(typeof sha==="string"&&/^[a-f0-9]{40}$/i.test(sha)){
  const exact=await safe(()=>get(raw+"/"+sha+"/evidence/dashboard.json"));
  if(exact?.source==="redacted-sqlite-worker"&&Array.isArray(exact.records))return exact;
 }
 return get(raw+"/nightguard-evidence/evidence/dashboard.json");
}
function runs(response){return list(response?.workflow_runs).filter(r=>Number.isSafeInteger(r.id)).map(r=>({id:r.id,name:string(r.name),branch:string(r.head_branch),sha:string(r.head_sha),status:string(r.status),conclusion:string(r.conclusion),createdAt:string(r.created_at),updatedAt:string(r.updated_at),url:"https://github.com/"+repository+"/actions/runs/"+r.id}));}
function prs(response){return list(response).filter(r=>Number.isSafeInteger(r.number)).map(r=>({number:r.number,title:string(r.title),state:string(r.state),draft:Boolean(r.draft),head:string(r.head?.ref),base:string(r.base?.ref),updatedAt:string(r.updated_at),url:"https://github.com/"+repository+"/pull/"+r.number}));}
function gate(checks,sha){
 const check=list(checks?.check_runs).filter(c=>c.app?.id===12526&&c.app?.slug==="sonarqubecloud"&&c.name==="SonarCloud Code Analysis"&&c.head_sha===sha&&typeof c.details_url==="string"&&c.details_url.startsWith(sonar)&&!c.details_url.includes("pullRequest=")).sort((a,b)=>b.id-a.id)[0];
 return check?{status:check.status==="completed"?string(check.conclusion):"pending",sha,source:"SonarQube Cloud GitHub App",url:sonar,observedAt:string(check.completed_at||check.started_at)}:{status:"unavailable",sha,source:"No matching official check for this revision",url:sonar};
}
function packages(lock){
 const result=new Map();
 for(const [path,pkg] of Object.entries(lock?.packages||{})){
  if(!path.includes("node_modules/")||!pkg?.version)continue;
  const name=path.split("node_modules/").at(-1);
  if(!/^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(name)||!/^[0-9][a-z0-9.+-]{0,100}$/i.test(pkg.version))continue;
  result.set(name+"@"+pkg.version,{name,version:pkg.version});
 }
 return [...result.values()];
}
async function osvScan(sha){
 if(!/^[a-f0-9]{40}$/i.test(sha))return null;
 const lock=await get(raw+"/"+sha+"/package-lock.json");
 if(!lock?.packages)return null;
 const all=packages(lock),selected=all.slice(0,800);
 const groups=[];for(let i=0;i<selected.length;i+=100)groups.push(selected.slice(i,i+100));
 const reports=await Promise.all(groups.map(group=>get("https://api.osv.dev/v1/querybatch",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({queries:group.map(p=>({version:p.version,package:{name:p.name,ecosystem:"npm"}}))})})));
 let findings=[],partial=selected.length!==all.length;
 for(let i=0;i<groups.length;i++){
  if(!Array.isArray(reports[i]?.results)||reports[i].results.length!==groups[i].length)throw Error("Incomplete advisory response");
  for(let j=0;j<groups[i].length;j++){
   const result=reports[i].results[j],pkg=groups[i][j];
   if(result.next_page_token)partial=true;
   for(const v of list(result.vulns))if(typeof v.id==="string"&&/^[A-Z0-9-]{1,100}$/i.test(v.id))findings.push({name:pkg.name,version:pkg.version,id:v.id,summary:"Published vulnerability advisory",severity:"unknown",url:"https://osv.dev/vulnerability/"+encodeURIComponent(v.id)});
  }
 }
 const ids=[...new Set(findings.map(f=>f.id))].slice(0,24);
 const details=await Promise.all(ids.map(id=>safe(()=>get("https://api.osv.dev/v1/vulns/"+encodeURIComponent(id)))));
 const map=new Map(details.filter(Boolean).map(v=>[v.id,v]));
 findings=findings.map(f=>{const d=map.get(f.id);const sev=string(d?.database_specific?.severity).toLowerCase();return {...f,summary:string(d?.summary)||f.summary,severity:["critical","high","moderate","medium","low"].includes(sev)?sev==="moderate"?"medium":sev:"unknown"};});
 return {source:"OSV",sha,observedAt:new Date().toISOString(),packagesChecked:selected.length,totalPackages:all.length,partial,findings:findings.slice(0,400),total:findings.length};
}
export async function GET(request){
 const metadataOnly=request?.url&&new URL(request.url).searchParams.get("view")==="checks";
 const [head,workflows,pulls,published]=await Promise.all([safe(()=>git("/git/ref/heads/main")),safe(()=>git("/actions/runs?branch=main&per_page=15")),safe(()=>git("/pulls?state=open&per_page=20")),safe(workerSnapshot)]);
 const sha=string(head?.object?.sha);
 const exactRun=list(workflows?.workflow_runs).find(r=>r.head_sha===sha&&r.head_branch==="main"&&r.name==="NightGuard CI/CD"&&Number.isSafeInteger(r.id));
 const [checks,scan,jobResponse]=sha?await Promise.all([safe(()=>git("/commits/"+sha+"/check-runs?app_id=12526&filter=latest")),metadataOnly?Promise.resolve(null):safe(()=>osvScan(sha)),exactRun?safe(()=>git("/actions/runs/"+exactRun.id+"/jobs")):Promise.resolve(null)]):[null,null,null];
 const checkNames=new Set(["Install","Audit","Lint","Typecheck","Test","Build","Secret scan","Sonar quality gate"]);
 const buildJob=list(jobResponse?.jobs).find(j=>j.name==="build-and-test");
 const deployJob=list(jobResponse?.jobs).find(j=>j.name==="deploy");
 const verifiedChecks=list(buildJob?.steps).filter(s=>checkNames.has(s.name)).map(s=>({name:string(s.name),result:string(s.conclusion||s.status)}));
 const deployment=deployJob?{state:string(deployJob.conclusion||deployJob.status),message:deployJob.conclusion==="failure"?"CI build and deployment are separate; deployment failed.":"GitHub Actions deployment result."}:null;
 const snapshot={version:1,observedAt:new Date().toISOString(),repository,sha,workflows:workflows?runs(workflows):null,pulls:pulls?prs(pulls):null,gate:gate(checks,sha),scan,published:published?.source==="redacted-sqlite-worker"&&Array.isArray(published.records)?published:null,verifiedChecks,deployment,sources:{github:!!head,workflow:!!workflows,pullRequests:!!pulls,advisories:!!scan,worker:!!published}};
 return Response.json(snapshot,{headers:{"Cache-Control":"public, max-age=10, s-maxage=35, stale-while-revalidate=45","X-Content-Type-Options":"nosniff"}});
}
