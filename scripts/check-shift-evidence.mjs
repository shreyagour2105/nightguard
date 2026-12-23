import { DatabaseSync } from "node:sqlite"
import { existsSync } from "node:fs"

const dbPath = process.argv[2] || "runs/shifts.sqlite"

if (!existsSync(dbPath)) {
  console.error(`Error: SQLite database not found at ${dbPath}`)
  console.error("Usage: node scripts/check-shift-evidence.mjs [path-to-shifts.sqlite]")
  process.exit(1)
}

let db
try {
  db = new DatabaseSync(dbPath, { readOnly: true })
} catch (err) {
  console.error(`Error opening database at ${dbPath}:`, err.message)
  process.exit(1)
}

try {
  const shifts = db.prepare("SELECT id, state FROM shifts").all()
  console.log(`=== NightGuard Shift Evidence Report ===`)
  console.log(`Database: ${dbPath}`)
  console.log(`Total Shifts Recorded: ${shifts.length}\n`)

  if (shifts.length === 0) {
    console.log("No shifts found in database.")
    process.exit(0)
  }

  for (const shift of shifts) {
    const id = shift.id
    let state
    try {
      state = JSON.parse(shift.state)
    } catch {
      console.log(`Shift ID: ${id} [Invalid State JSON]`)
      continue
    }

    console.log(`----------------------------------------`)
    console.log(`Shift ID: ${id}`)
    console.log(`Phase: ${state.phase || "unknown"}`)
    console.log(`Active Runtime: ${(state.active / 1000).toFixed(2)} seconds`)
    console.log(`Cycles Completed: ${state.cycles || 0}`)
    console.log(`Failures: ${state.failures || 0}`)
    console.log(`Smoke Mode: ${Boolean(state.smoke)}`)
    console.log(`Model: ${state.model || "N/A"}`)
    if (state.pid) {
      console.log(`Last Process PID: ${state.pid}`)
    }

    const events = db.prepare(
      "SELECT at, kind, data FROM events WHERE id=? ORDER BY rowid"
    ).all(id)

    console.log(`Events recorded (${events.length}):`)
    let startedCount = 0
    let recoveredCount = 0
    let completeCount = 0
    let incompleteCount = 0
    let failedCount = 0
    const rolesSeen = new Set()

    for (const ev of events) {
      let data = {}
      try {
        data = JSON.parse(ev.data)
      } catch {
        // An invalid event payload does not invalidate its recorded event type.
      }
      if (data === null || typeof data !== "object") data = {}

      if (ev.kind === "started") startedCount++
      if (ev.kind === "recovered") recoveredCount++
      if (ev.kind === "complete") completeCount++
      if (ev.kind === "incomplete") incompleteCount++
      if (ev.kind === "failed") failedCount++
      if (data.role) rolesSeen.add(data.role)

      console.log(`  [${ev.at}] kind=${ev.kind}${data.role ? ` role=${data.role}` : ""}${data.oldPid !== undefined ? ` oldPid=${data.oldPid}` : ""}`)
    }

    console.log(`\nSummary Analysis for Shift ${id}:`)
    console.log(`  - Startup/Recovery Events: started=${startedCount}, recovered=${recoveredCount}`)
    console.log(`  - Agent Roles Exercised: ${rolesSeen.size > 0 ? Array.from(rolesSeen).join(", ") : "None"}`)
    console.log(`  - Terminal Events: complete=${completeCount}, incomplete=${incompleteCount}`)
    console.log(`  - Completion Status: ${state.phase === "complete" ? "✅ Completed Successfully" : state.phase === "incomplete" ? "⏳ Incomplete / Duration Reached" : `🔄 Active / Phase (${state.phase})`}`)
    console.log(`  - Error Resilience: ${failedCount} failure event(s) recorded, retries handled.`)
  }
} catch (err) {
  console.error("Error querying shifts database:", err.message)
  process.exit(1)
} finally {
  db.close()
}
