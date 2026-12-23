import { DatabaseSync } from "node:sqlite"

const dbPath = "runs/shifts.sqlite"

function parseObject(value) {
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

function summarizeEvents(events) {
  const counts = { started: 0, recovered: 0, complete: 0, incomplete: 0, failed: 0 }
  const roles = new Set()
  let terminal = null
  let unresolvedFailure = false
  for (const event of events) {
    if (Object.hasOwn(counts, event.kind)) counts[event.kind]++
    const data = parseObject(event.data)
    if (typeof data?.role === "string" && ["scout", "remediator", "gatekeeper"].includes(data.role)) roles.add(data.role)
    if (event.kind === "started" || event.kind === "recovered") terminal = null
    if (event.kind === "complete" || event.kind === "incomplete") terminal = event.kind
    if (event.kind === "failed") unresolvedFailure = true
    if (["audit", "sonar", "inference", "proposal", "complete"].includes(event.kind)) unresolvedFailure = false
    console.log(`  [${event.at}] kind=${event.kind}${roles.has(data?.role) ? ` role=${data.role}` : ""}`)
  }
  return { counts, roles: [...roles], terminal, unresolvedFailure }
}

function reportShift(db, shift) {
  const state = parseObject(shift.state)
  if (!state || !Number.isFinite(state.active) || state.active < 0) {
    console.error("Invalid state for shift", shift.id)
    process.exitCode = 1
    return
  }
  console.log("\n----------------------------------------")
  console.log("Shift ID:", shift.id)
  console.log("Phase:", state.phase)
  console.log("Active runtime (seconds):", (state.active / 1000).toFixed(2))
  console.log("Completed cycles:", state.cycles)
  console.log("Failures:", state.failures)
  console.log("Smoke mode:", state.smoke === true)
  const events = db.prepare("SELECT at, kind, data FROM events WHERE id=? ORDER BY rowid").all(shift.id)
  console.log("Events recorded:", events.length)
  const { counts, roles, terminal, unresolvedFailure } = summarizeEvents(events)
  console.log("Startup/recovery:", counts.started, counts.recovered)
  console.log("Agent roles:", roles.join(", ") || "None recorded")
  console.log("Terminal events:", counts.complete, "complete;", counts.incomplete, "incomplete")
  const complete = terminal === "complete" && state.phase === "complete"
  const status = complete ? "Completed" : terminal === "incomplete" ? "Incomplete" : "No terminal event at current checkpoint"
  console.log("Completion status:", status)
  console.log("Failure events:", counts.failed)
  console.log("Failure recovery:", unresolvedFailure || state.retrying ? "Unresolved retry/failure" : "No unresolved retry recorded")
}

function main() {
  // Restrict inspection to the repository's known local evidence database.
  // The utility does not accept arbitrary filesystem paths.
  if (process.argv.length > 2) {
    console.error("Usage: node scripts/check-shift-evidence.mjs (reads runs/shifts.sqlite)")
    process.exitCode = 1
    return
  }
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
    const shifts = db.prepare("SELECT id, state FROM shifts").all()
    console.log("=== NightGuard Shift Evidence Report ===")
    console.log("Total shifts recorded:", shifts.length)
    for (const shift of shifts) reportShift(db, shift)
  } catch (error) {
    console.error("Unable to read shift evidence:", error.message)
    process.exitCode = 1
  } finally {
    db?.close()
  }
}

main()
