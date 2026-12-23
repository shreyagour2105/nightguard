import { expect, it } from "vitest"
import { parseLockfile, parseAudit, fetchSonarQubeIssues } from "./index"
it("handles direct and transitive advisories without inventing a fix", () => {
  const result = parseAudit(
    {
      vulnerabilities: {
        lib: {
          severity: "moderate",
          via: [
            { source: 12, title: "Finding", url: "https://example.org/a" },
            "sub",
          ],
          fixAvailable: true,
        },
      },
    },
    new Map([["lib", "1.0.0"]]),
  )
  expect(result).toHaveLength(2)
  expect(result[0]).toMatchObject({
    severity: "medium",
    advisoryId: "12",
    installedVersion: "1.0.0",
    fixedVersion: null,
  })
  expect(result[1]?.advisoryId).toBe("sub")
})
it("rejects incomplete scans", async () => {
  expect(() => parseAudit({ error: "unavailable" })).toThrow()
  await expect(fetchSonarQubeIssues("configured", "")).rejects.toThrow()
})

it("reads the repository workspace lockfile without a legacy dependencies table", async () => {
  const versions = await parseLockfile(process.cwd())
  expect(versions.get("@future-agi/omega-sdk")).toMatch(/^1\./)
})
