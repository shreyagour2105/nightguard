import { cpSync, readdirSync } from "node:fs"
for (const name of readdirSync("dist/packages")) {
  cpSync("dist/packages/" + name + "/src", "packages/" + name + "/dist", {
    recursive: true,
  })
}
