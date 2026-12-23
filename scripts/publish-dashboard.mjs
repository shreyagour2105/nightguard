import { DatabaseSync } from "node:sqlite";
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const REPO = "shreyagour2105/nightguard";
const BRANCH = "nightguard-evidence";
const PATH = "evidence/dashboard.json";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const phases = new Set(["audit","triage","sonar","scout","remediator","tirion","gatekeeper","complete"]);
const kinds = new Set(["started","recovered","audit","sonar","inference","proposal","failed","complete","incomplete"]);
const roles = new Set(["scout","remediator","gatekeeper"]);
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;
function counts(value) {
  return Object.fromEntries(["critical","high","moderate","medium","low","info","total","blocker","major","minor"].map(key=>[key,count(value?.[key])]).filter(([,value])=>value!==undefined));
}
function time(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : undefined;
}
function model(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9:._-]{0,99}$/i.test(value) ? value : undefined;
}
export function redactEvent(id,row) {
  if (!uuid.test(id) || !kinds.has(row.kind) || !time(row.at)) return null;
  const raw=JSON.parse(row.data);
  const output={id,at:time(row.at),kind:row.kind};
  if(uuid.test(String(raw.taskId)))output.taskId=raw.taskId;
  if(uuid.test(String(raw.attemptId)))output.attemptId=raw.attemptId;
  if(row.kind==="started" || row.kind==="recovered")output.model=model(raw.model);
  if(row.kind==="audit")output.counts=counts(raw.counts ?? raw.metadata?.vulnerabilities);
  if(row.kind==="sonar"){output.total=count(raw.total);output.counts=counts(raw.counts);}
  if(row.kind==="inference")output.role=roles.has(raw.role)?raw.role:"legacy-triage";
  if(row.kind==="failed" && phases.has(raw.phase))output.phase=raw.phase;
  if(row.kind==="proposal" && /^[a-f0-9]{40}$/i.test(String(raw.commitSha)))output.commitSha=raw.commitSha;
  return output;
}
export function readSnapshot(file="runs/shifts.sqlite"){
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    db.exec("PRAGMA busy_timeout=5000; BEGIN");
    const records=[];
    for(const {id,state:serialized} of db.prepare("SELECT id,state FROM shifts ORDER BY rowid DESC LIMIT 5").all()){
      if(!uuid.test(id))continue;
      const s=JSON.parse(serialized);
      if(typeof s.smoke!=="boolean" || !Number.isFinite(s.active) || s.active<0 || !phases.has(s.phase))continue;
      const last=db.prepare("SELECT at FROM events WHERE id=? ORDER BY rowid DESC LIMIT 1").get(id);
      records.push({id,phase:s.phase,activeMs:Math.floor(s.active),cycles:count(s.cycles),failures:count(s.failures),smoke:s.smoke,lastRecordedAt:time(last?.at),workerVersion:s.taskId?"multi-role":"legacy-triage"});
      const rows=db.prepare("SELECT at,kind,data FROM events WHERE id=? AND kind!='heartbeat' ORDER BY rowid DESC LIMIT 2000").all(id).reverse();
      for(const row of rows){const event=redactEvent(id,row);if(event)records.push(event);}
    }
    db.exec("COMMIT");
    if(!records.length)throw Error("No valid worker records found");
    return {version:1,source:"redacted-sqlite-worker",publishedAt:new Date().toISOString(),records};
  }finally{db.close();}
}
function callGh(args,input){
  const result=spawnSync("/opt/homebrew/bin/gh",args,{
    input,
    encoding:"utf8",
    timeout:30000,
    maxBuffer:2_000_000,
    env:{...process.env,PATH:"/usr/bin:/bin:/usr/sbin:/sbin"}
  });
  return result;
}
function publish(snapshot){
  const endpoint="repos/"+REPO+"/contents/"+PATH;
  const existing=callGh(["api",endpoint+"?ref="+BRANCH,"--jq",".sha"]);
  if(existing.status!==0&&!String(existing.stderr).includes("HTTP 404"))throw Error("GitHub lookup failed. Check gh auth status and repository permissions.");
  const sha=existing.status===0?existing.stdout.trim():undefined;
  const payload={message:"chore(evidence): sync redacted worker checkpoint",branch:BRANCH,content:Buffer.from(JSON.stringify(snapshot,null,2)).toString("base64"),...(sha?{sha}:{})};
  const result=callGh(["api","--method","PUT",endpoint,"--input","-"],JSON.stringify(payload));
  if(result.status!==0)throw Error("GitHub write failed. Check branch access and retry.");
  console.log("Published redacted snapshot at "+snapshot.publishedAt+" ("+snapshot.records.length+" records)");
}
async function main(){
  const flags=new Set(process.argv.slice(2));
  if([...flags].some(f=>!["--watch","--publish"].includes(f)))throw Error("Use --publish to share only redacted checkpoint data; add --watch to refresh.");
  if(!flags.has("--publish")){
    const s=readSnapshot();
    console.log("Dry run: "+s.records.length+" allowlisted records. No network write. Use --publish to publish these fields publicly.");
    return;
  }
  let prior="";
  do{
    try{
      const snapshot=readSnapshot();
      const digest=createHash("sha256").update(JSON.stringify(snapshot.records)).digest("hex");
      if(digest!==prior){publish(snapshot);prior=digest;}
    }catch(error){console.error(error.message);if(!flags.has("--watch"))process.exitCode=1;}
    if(flags.has("--watch"))await sleep(120000);
  }while(flags.has("--watch"));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) await main();
