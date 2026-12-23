import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, writeFileSync, copyFileSync, rmSync } from "node:fs"
import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import { DatabaseSync } from "node:sqlite"
import { join } from "node:path"
import { EchoModelProvider } from "@future-agi/omega-core/testing"
import { inferRole } from "./roles.mjs"

test("Omega SDK accepts all three role definitions using its offline Echo provider", async () => {
  for (const role of ["scout", "remediator", "gatekeeper"]) {
    const result = await inferRole(
      {
        role,
        model: "echo",
        sessionId: crypto.randomUUID(),
        input: { marker: role },
      },
      { providers: [new EchoModelProvider()] },
    )
    assert.ok(result.content.includes(role))
  }
})
test("SIGKILL recovery keeps the run and task, changes attempt and skips committed audit", async (t) => {
  const cwd = mkdtempSync(join(process.cwd(), "worker-test-"))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  copyFileSync("scripts/worker.mjs", join(cwd, "worker.mjs"))
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "fixture", version: "1.0.0" }),
  )
  writeFileSync(
    join(cwd, "package-lock.json"),
    JSON.stringify({ name: "fixture", lockfileVersion: 3, packages: {} }),
  )
  writeFileSync(
    join(cwd, "infer.mjs"),
    `
    import {readFileSync} from 'node:fs'
    const {role,input}=JSON.parse(readFileSync(0,'utf8'))
    if(role==='remediator'&&!input.scout||role==='gatekeeper'&&!input.remediator) process.exit(1)
    console.log(JSON.stringify({content:role+process.env.GEMINI_API_KEY}))
  `,
  )
  const options = {
    cwd,
    env: {
      PATH: process.env.PATH,
      npm_config_cache: join(cwd, "cache"),
      GEMINI_API_KEY: "fixture-secret",
    },
    timeout: 15000,
  }
  const worker = spawn(
    process.execPath,
    ["worker.mjs", "--smoke", "--pause-after-audit"],
    options,
  )
  const closed = once(worker, "close")
  let output = ""
  worker.stdout.on("data", (chunk) => {
    output += chunk
    if (output.includes(" audit 0 scout ")) worker.kill("SIGKILL")
  })
  assert.equal((await closed)[1], "SIGKILL")
  const id = output.split(" ")[1]
  const args = ["worker.mjs", "--smoke", "--resume=" + id]
  const resumed = spawnSync(process.execPath, args, options)
  assert.equal(resumed.status, 0, resumed.stderr.toString())
  assert.notEqual(spawnSync(process.execPath, args, options).status, 0)
  const db = new DatabaseSync(join(cwd, "runs/shifts.sqlite"), {
    readOnly: true,
  })
  const events = db.prepare("SELECT * FROM events ORDER BY rowid").all()
  db.close()
  assert.deepEqual(
    events.map((e) => e.kind),
    [
      "started",
      "audit",
      "recovered",
      "inference",
      "inference",
      "inference",
      "complete",
    ],
  )
  assert.ok(
    events.every((e) => e.id === id && !e.data.includes("fixture-secret")),
  )
  const data = events.map((e) => JSON.parse(e.data))
  assert.equal(new Set(data.map((e) => e.taskId)).size, 1)
  assert.equal(new Set(data.map((e) => e.attemptId)).size, 2)
  assert.deepEqual(
    data.filter((e) => e.role).map((e) => e.role),
    ["scout", "remediator", "gatekeeper"],
  )
})
