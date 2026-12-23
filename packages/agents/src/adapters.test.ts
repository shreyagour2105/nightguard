import { expect, it, vi, afterEach } from "vitest"
import { verifyPatch, proposeLockUpdate } from "./adapters"
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
it("rejects an invalid Tirion target before execution", async () => {
  await expect(proposeLockUpdate("--help", "1.0.0", 500)).rejects.toThrow()
})
it("denies a different patch and missing checks", async () => {
  vi.stubEnv("GITHUB_REPOSITORY", "org/repo")
  const diff = "diff --git a/package-lock.json b/package-lock.json\n"
  const sha = "1".repeat(40)
  const get = vi
    .fn()
    .mockResolvedValueOnce(new Response(diff))
    .mockResolvedValueOnce(new Response(diff))
    .mockResolvedValueOnce(Response.json({ workflow_runs: [] }))
  vi.stubGlobal("fetch", get)
  expect((await verifyPatch(sha, "different")).valid).toBe(false)
  expect((await verifyPatch(sha, diff)).valid).toBe(false)
})

import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
it("uses a disposable Git clone and restricts a fixture CLI to lockfile proposals", async () => {
  const dir = mkdtempSync(join(tmpdir(), "adapter-test-"))
  try {
    vi.stubEnv("PATH", dir + ":" + process.env.PATH)
    vi.stubEnv("GITHUB_TOKEN", "fixture")
    const stub = (action: string) =>
      writeFileSync(
        join(dir, "tirion"),
        '#!/bin/sh\nset -eu\ntest "$1" = --headless\ntest -z "${GITHUB_TOKEN:-}"\n' +
          action,
        { mode: 0o700 },
      )
    stub("echo ' ' >> package-lock.json")
    const result = await proposeLockUpdate("example", "1.2.3", 5000)
    expect(result.diff).toContain(
      "diff --git a/package-lock.json b/package-lock.json",
    )
    expect(result.commitSha).not.toEqual(result.base)
    stub("touch outside")
    await expect(proposeLockUpdate("example", "1.2.3", 5000)).rejects.toThrow(
      "scope",
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 30000)
