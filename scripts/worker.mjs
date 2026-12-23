import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { DatabaseSync } from "node:sqlite"
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { setTimeout as sleep } from "node:timers/promises"
import { performance } from "node:perf_hooks"

process.umask(0o077)
const flags = process.argv.slice(2)
if (
  flags.some(
    (a) =>
      !["--smoke", "--pause-after-audit"].includes(a) &&
      !a.startsWith("--resume="),
  ) ||
  flags.filter((a) => a.startsWith("--resume=")).length > 1
)
  throw Error("Invalid options")
const smoke = process.argv.includes("--smoke")
const id =
  process.argv.find((a) => a.startsWith("--resume="))?.slice(9) ??
  crypto.randomUUID()
if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("Invalid run id")
mkdirSync("runs", { recursive: true })
const db = new DatabaseSync("runs/shifts.sqlite")
db.exec(`PRAGMA synchronous=FULL;
CREATE TABLE IF NOT EXISTS shifts(id TEXT PRIMARY KEY, state TEXT);
CREATE TABLE IF NOT EXISTS events(id TEXT, at TEXT, kind TEXT, data TEXT);`)
const previous = db.prepare("SELECT state FROM shifts WHERE id=?").get(id) ?? {}
if (!previous.state && process.argv.some((a) => a.startsWith("--resume=")))
  throw Error("Unknown run")
const state = previous.state
  ? JSON.parse(previous.state)
  : {
      smoke,
      active: 0,
      cycles: 0,
      failures: 0,
      phase: "audit",
      due: 0,
      model: "google:" + (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"),
    }
if (state.smoke !== smoke || state.phase === "complete")
  throw Error("Wrong mode or completed run")
if (previous.state) {
  try {
    process.kill(state.pid, 0)
    throw Error("Already running")
  } catch (e) {
    if (e.code !== "ESRCH") throw e
  }
}
const sonarProject = process.env.SONAR_PROJECT_KEY || ""
const sonarBranch = process.env.SONAR_BRANCH || "main"
const approved = process.env.NIGHTGUARD_TIRION_TARGET || ""
if (Boolean(sonarProject) !== Boolean(process.env.SONAR_TOKEN))
  throw Error("Incomplete Sonar configuration")
if (
  approved &&
  !/^(@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*@\d+\.\d+\.\d+$/.test(approved)
)
  throw Error("Invalid Tirion target")
const configuration = JSON.stringify([sonarProject, sonarBranch, approved])
if (state.configuration && state.configuration !== configuration)
  throw Error("Restore original shift configuration")
state.configuration = configuration
const oldPid = state.pid
state.pid = process.pid
state.taskId ??= crypto.randomUUID()
state.attemptId = crypto.randomUUID()
if (state.phase === "triage") state.phase = "scout"
let tick = performance.now()
function save(kind, data = {}) {
  const now = performance.now()
  state.active += now - tick
  tick = now
  const at = new Date().toISOString()
  db.exec("BEGIN IMMEDIATE")
  const current =
    db.prepare("SELECT state FROM shifts WHERE id=?").get(id) ?? {}
  if (current?.state !== previous?.state) throw Error("Concurrent worker")
  const json = JSON.stringify(state)
  db.prepare("INSERT OR REPLACE INTO shifts VALUES (?,?)").run(id, json)
  db.prepare("INSERT INTO events VALUES (?,?,?,?)").run(
    id,
    at,
    kind,
    JSON.stringify({
      ...data,
      taskId: state.taskId,
      attemptId: state.attemptId,
    }),
  )
  db.exec("COMMIT")
  previous.state = json
  console.log(at, id, kind, state.cycles, state.phase, state.pid)
}
let key = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
if (!key) {
  try {
    key = JSON.parse(readFileSync(homedir() + "/.omega/connect.json", "utf8"))
      .credentials.google.secret
  } catch {
    throw Error("Set GEMINI_API_KEY before launching")
  }
}
if (typeof key !== "string" || !key.trim())
  throw Error("Missing Google credential")
const env = {
  PATH: process.env.PATH,
  HOME: homedir(),
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
      /^(https?_proxy|no_proxy|node_extra_ca_certs|ssl_cert_file|npm_config_cache)$/i.test(
        name,
      ),
    ),
  ),
}
function infer(role) {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./infer.mjs", import.meta.url))],
    {
      input: JSON.stringify({
        model: state.model,
        role,
        sessionId: [id, state.cycles, role].join("-"),
        input: {
          sonar: state.sonar,
          proposalGenerated: Boolean(state.proposal),
          counts: state.counts,
          packages: state.packages,
          scout: state.scout,
          remediator: state.remediator,
        },
      }),
      env: { ...env, GEMINI_API_KEY: key },
      timeout: 120000,
      killSignal: "SIGKILL",
      encoding: "utf8",
    },
  )
  if (result.status !== 0) throw Error("Inference unavailable")
  const { content } = JSON.parse(result.stdout)
  if (!content?.trim()) throw Error("Empty response")
  return content.replaceAll(key, "[redacted]")
}
function adapter(script, credentials, input) {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL(script, import.meta.url))],
    {
      input: JSON.stringify(input),
      encoding: "utf8",
      timeout: 240000,
      killSignal: "SIGKILL",
      maxBuffer: 5000000,
      env: { ...env, ...credentials },
    },
  )
  if (result.status !== 0) throw Error("Adapter failed")
  for (const secret of [
    key,
    credentials.TIRION_API_KEY,
    credentials.SONAR_TOKEN,
  ]) {
    if (secret && result.stdout.includes(secret))
      throw Error("Sensitive output")
  }
  return JSON.parse(result.stdout)
}
save(oldPid ? "recovered" : "started", { oldPid, model: state.model })
const duration = smoke ? 0 : 21600000
while (true) {
  if (
    state.cycles &&
    state.phase === "audit" &&
    state.active >= duration &&
    !state.retrying
  ) {
    state.phase = "complete"
    save("complete")
    break
  }
  if (
    !smoke &&
    state.active >= duration &&
    (state.retrying || state.phase === "audit")
  ) {
    save("incomplete")
    process.exitCode = 1
    break
  }
  if (state.due > Date.now()) {
    await sleep(
      Math.min(
        30000,
        state.due - Date.now(),
        state.cycles ? Math.max(1, duration - state.active) : 30000,
      ),
    )
    save("heartbeat")
    continue
  }
  try {
    if (state.phase === "audit") {
      const result = spawnSync(
        process.execPath,
        [
          join(dirname(process.execPath), "npm"),
          "audit",
          "--json",
          "--fetch-retries=1",
        ],
        {
          timeout: 90000,
          killSignal: "SIGKILL",
          encoding: "utf8",
          maxBuffer: 16000000,
          env,
        },
      )
      if (![0, 1].includes(result.status)) throw Error("Audit failed")
      const audit = JSON.parse(result.stdout)
      if (!audit.metadata?.vulnerabilities || !audit.vulnerabilities)
        throw Error("Audit unavailable")
      state.counts = audit.metadata.vulnerabilities
      state.packages = Object.entries(audit.vulnerabilities)
        .slice(0, 50)
        .map(([name, v]) => ({
          name,
          severity: v.severity,
          range: v.range,
          fix: v.fixAvailable,
        }))
      state.phase = sonarProject ? "sonar" : "scout"
      state.target = approved
        ? state.packages.find(
            (p) =>
              p.fix?.name === p.name &&
              p.name + "@" + p.fix.version === approved,
          )?.fix
        : null
      save("audit", { counts: state.counts, packages: state.packages })
      if (smoke && flags.includes("--pause-after-audit")) await sleep(60000)
    }
    if (state.phase === "sonar") {
      state.sonar = adapter(
        "./scan-sonar.mjs",
        {
          SONAR_TOKEN: process.env.SONAR_TOKEN,
          SONAR_PROJECT_KEY: sonarProject,
          SONAR_BRANCH: sonarBranch,
        },
        {},
      )
      state.phase = "scout"
      save("sonar", state.sonar)
    }
    if (state.phase === "tirion") {
      const proposal = adapter(
        "./propose.mjs",
        { TIRION_API_KEY: process.env.TIRION_API_KEY },
        state.target,
      )
      state.proposal = proposal.commitSha
      state.phase = "gatekeeper"
      save("proposal", proposal)
    }
    const role = state.phase
    const content = infer(role)
    state.retrying = false
    if (role === "gatekeeper") {
      state.cycles++
      state.phase = "audit"
      delete state.scout
      delete state.remediator
      state.due = Date.now() + 600000
    } else {
      state[role] = content
      state.phase =
        role === "scout"
          ? "remediator"
          : state.target && !state.proposal
            ? "tirion"
            : "gatekeeper"
    }
    save("inference", { role, content })
  } catch {
    state.failures++
    state.retrying = true
    state.due = Date.now() + 60000
    save("failed", { phase: state.phase })
    if (smoke || state.active >= duration) {
      process.exitCode = 1
      break
    }
  }
}
db.close()
