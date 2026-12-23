import { it, expect, vi } from "vitest"
import { once } from "node:events"
import { z } from "zod"
vi.mock("@nightguard/security", () => ({
  generateScanReport: vi.fn().mockResolvedValue({
    npmFindings: [],
    sonarqubeIssues: [],
    totalFindings: 0,
  }),
}))
it("limits browser access, refuses caller credentials and prevents a cancelled scan from restarting", async () => {
  vi.stubEnv("PORT", "0")
  const { server } = await import("./index")
  try {
    if (!server.listening) await once(server, "listening")
    const address = server.address()
    if (!address || typeof address === "string")
      throw Error("Missing test port")
    const base = "http://127.0.0.1:" + address.port
    const post = (
      path: string,
      body: unknown,
      origin = "http://localhost:5173",
    ) =>
      fetch(base + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify(body),
      })
    expect((await fetch(base + "/health")).ok).toBe(true)
    expect((await post("/shift/start", {}, "https://example.org")).status).toBe(
      403,
    )
    expect(
      (await post("/shift/start", { gitHubToken: "fixture" })).status,
    ).toBe(400)
    const start = await post("/shift/start", {})
    const id = z.object({ runId: z.string().uuid() }).parse(await start.json())
    const snapshot = z
      .object({ evidenceChain: z.string() })
      .parse(await (await post("/snapshot", id)).json())
    expect(JSON.parse(snapshot.evidenceChain)).toMatchObject(id)
    expect((await fetch(base + "/shift/" + id.runId)).ok).toBe(true)
    expect((await fetch(base + "/scan/" + id.runId)).ok).toBe(true)
    expect((await post("/scout/run", id)).ok).toBe(true)
    expect((await post("/emergency-stop", id)).ok).toBe(true)
    expect((await post("/scout/run", id)).status).toBe(409)
  } finally {
    server.close()
    vi.unstubAllEnvs()
  }
}, 30000)
