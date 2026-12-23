import { runAgent } from '@future-agi/omega-sdk'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { setTimeout as sleep } from 'node:timers/promises'
import { performance } from 'node:perf_hooks'

process.umask(0o077)
const smoke = process.argv.includes('--smoke')
const id = process.argv.find(a => a.startsWith('--resume='))?.slice(9) ?? crypto.randomUUID()
if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid run id')
mkdirSync('runs', {recursive:true})
const db = new DatabaseSync('runs/shifts.sqlite')
db.exec(`PRAGMA synchronous=FULL;
CREATE TABLE IF NOT EXISTS shifts(id TEXT PRIMARY KEY, state TEXT);
CREATE TABLE IF NOT EXISTS events(id TEXT, at TEXT, kind TEXT, data TEXT);`)
const previous = db.prepare('SELECT state FROM shifts WHERE id=?').get(id) ?? {}
if (!previous.state && process.argv.some(a=>a.startsWith('--resume='))) throw Error('Unknown run')
const state = previous.state ? JSON.parse(previous.state) : {
  smoke, active:0, cycles:0, failures:0, phase:'audit', due:0,
  model:'google:'+(process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite')
}
if (state.smoke !== smoke || state.phase==='complete') throw Error('Wrong mode or completed run')
if (previous.state) {
  try { process.kill(state.pid,0); throw Error('Already running') }
  catch(e) { if(e.code!=='ESRCH') throw e }
}
const oldPid=state.pid
state.pid=process.pid
let tick=performance.now()
function save(kind,data={}) {
  const now=performance.now()
  state.active+=now-tick
  tick=now
  const at=new Date().toISOString()
  db.exec('BEGIN IMMEDIATE')
  const current=db.prepare('SELECT state FROM shifts WHERE id=?').get(id) ?? {}
  if(current?.state!==previous?.state) throw Error('Concurrent worker')
  const json=JSON.stringify(state)
  db.prepare('INSERT OR REPLACE INTO shifts VALUES (?,?)').run(id,json)
  db.prepare('INSERT INTO events VALUES (?,?,?,?)').run(id,at,kind,JSON.stringify(data))
  db.exec('COMMIT')
  previous.state=json
  console.log(at,id,kind,state.cycles,state.phase,state.pid)
}
if(!process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY)
  process.env.GEMINI_API_KEY=JSON.parse(readFileSync(homedir()+'/.omega/connect.json','utf8')).credentials.google.secret
save(oldPid?'recovered':'started',{oldPid,model:state.model})
const duration=smoke?0:21600000
while(true){
  if(state.cycles && state.active>=duration){
    state.phase='complete'
    save('complete')
    break
  }
  if(state.due>Date.now()){
    await sleep(Math.min(30000,state.due-Date.now(),state.cycles?Math.max(1,duration-state.active):30000))
    save('heartbeat')
    continue
  }
  try {
    if(state.phase==='audit'){
      let raw
      try { raw=execFileSync('npm',['audit','--json','--fetch-retries=1'],{
        timeout:90000,encoding:'utf8',maxBuffer:16000000,env:{PATH:process.env.PATH,HOME:homedir()}
      }) } catch(e){raw=e.stdout}
      const audit=JSON.parse(raw)
      if(!audit.metadata?.vulnerabilities || !audit.vulnerabilities) throw Error('Audit unavailable')
      state.counts=audit.metadata.vulnerabilities
      state.phase='triage'
      save('audit',audit)
      if(smoke && process.argv.includes('--pause-after-audit')) await sleep(60000)
    }
    const result=await runAgent({name:'NightGuard',model:state.model,
      instructions:'Give a concise defensive dependency maintenance recommendation based on npm audit severity totals. Do not claim fixes.'},
      JSON.stringify(state.counts))
    if(!result.content?.trim()) throw Error('Empty response')
    state.cycles++
    state.phase='audit'
    state.due=Date.now()+600000
    save('inference',{content:result.content,usage:result.usage})
  } catch(e){
    const message=String(e.message).replaceAll(process.env.GEMINI_API_KEY||process.env.GOOGLE_API_KEY||'unused','[redacted]').slice(0,200)
    state.failures++
    state.due=Date.now()+60000
    save('failed',{message})
    console.error(message)
    if(smoke || state.active>=duration) process.exit(1)
  }
}
db.close()
