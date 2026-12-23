import { readFileSync } from "node:fs"
import { inferRole } from "./roles.mjs"
try {
  process.stdout.write(
    JSON.stringify(await inferRole(JSON.parse(readFileSync(0, "utf8")))),
  )
} catch {
  process.exitCode = 1
}
