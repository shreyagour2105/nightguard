import { proposeLockUpdate } from "@nightguard/agents"
import { readFileSync } from "node:fs"
try {
  const { name, version } = JSON.parse(readFileSync(0, "utf8"))
  const proposal = await proposeLockUpdate(name, version, 120000)
  process.stdout.write(JSON.stringify(proposal))
} catch {
  process.exitCode = 1
}
