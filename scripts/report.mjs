import { DatabaseSync } from "node:sqlite"
const db = new DatabaseSync("runs/shifts.sqlite", { readOnly: true })
const id = process.argv[2]
if (!id) {
  for (const { id, state } of db
    .prepare("SELECT * FROM shifts ORDER BY rowid DESC")
    .all()) {
    const { phase, active, cycles, failures, smoke } = JSON.parse(state)
    console.log(
      JSON.stringify({ id, phase, activeMs: active, cycles, failures, smoke }),
    )
  }
} else {
  const events = db
    .prepare(
      "SELECT at,kind,data FROM events WHERE id=? AND kind!='heartbeat' ORDER BY rowid",
    )
    .all(id)
  if (!events.length) throw Error("Unknown shift")
  for (const { at, kind, data } of events)
    console.log(JSON.stringify({ id, at, kind, ...JSON.parse(data) }))
}
db.close()
