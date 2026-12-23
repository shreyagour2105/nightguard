import { verifyPatch } from "@nightguard/agents"
import express from "express"
import http from "node:http"
import { Server } from "socket.io"
import { z } from "zod"
import { EvidenceChain } from "@nightguard/integrations"
import { generateScanReport, type ScanResults } from "@nightguard/security"
import { remediationPlanSchema, type WorkflowState } from "@nightguard/agents"

const app = express()
const server = http.createServer(app)
const origins = new Set(
  [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    process.env.DASHBOARD_ORIGIN,
  ].filter(Boolean),
)
const io = new Server(server, {
  allowRequest: (req, done) => done(null, origins.has(req.headers.origin)),
})
app.use(express.json({ limit: "64kb" }))
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  })
  if (req.headers.origin && !origins.has(req.headers.origin))
    return res.sendStatus(403)
  if (req.method === "POST" && !req.is("application/json"))
    return res.sendStatus(415)
  next()
})
interface Run {
  runId: string
  taskId: string
  attemptId: string
  createdAt: string
  updatedAt: string
  workflow: WorkflowState
  status: "running" | "completed" | "cancelled"
  currentPhase: "scout" | "remediator" | "gatekeeper" | "report"
  evidenceChain: EvidenceChain
  scanResults: ScanResults
}
const runs = new Map<string, Run>()
function scan() {
  return generateScanReport(
    ".",
    process.env.SONAR_TOKEN ?? "",
    process.env.SONAR_PROJECT_KEY ?? "",
  )
}
function view(run: Run) {
  const { evidenceChain, scanResults, ...info } = run
  return {
    ...info,
    metadata: {
      ...info,
      repositoriesChecked: 1,
      findingsDiscovered: scanResults.totalFindings,
      recoveryEvents: 0,
      uniqueRemediations: 0,
      failedAttempts: evidenceChain
        .getLinksByType("verification-result")
        .filter((link) => link.description === "BLOCKED").length,
    },
    evidenceChain: evidenceChain.toJson(run.runId),
  }
}
app.get("/health", (_req, res) =>
  res.json({ status: "ok", timestamp: new Date().toISOString() }),
)
app.post("/shift/start", async (req, res) => {
  const input = z
    .object({ taskId: z.string().uuid().optional() })
    .strict()
    .safeParse(req.body)
  if (!input.success)
    return res
      .status(400)
      .json({ error: "Only a local scan and optional taskId are supported" })
  const now = new Date().toISOString()
  const run: Run = {
    runId: crypto.randomUUID(),
    attemptId: crypto.randomUUID(),
    taskId: input.data.taskId ?? crypto.randomUUID(),
    createdAt: now,
    updatedAt: now,
    status: "running",
    workflow: "DISCOVERING",
    currentPhase: "scout",
    evidenceChain: new EvidenceChain(),
    scanResults: await scan(),
  }
  run.evidenceChain.addLink({
    id: crypto.randomUUID(),
    timestamp: now,
    type: "advisory",
    reference: "package-lock.json",
    description: "Local scan started",
  })
  runs.set(run.runId, run)
  res.json({ ...view(run), status: "started", scanResults: run.scanResults })
})
app.post("/snapshot", (req, res) => {
  const input = z.object({ runId: z.string().uuid() }).safeParse(req.body)
  if (!input.success) return res.sendStatus(400)
  const run = runs.get(input.data.runId)
  if (!run) return res.sendStatus(404)
  res.json({ ...view(run), scanResults: run.scanResults })
})
app.get("/shift/:runId", (req, res) => {
  const run = runs.get(req.params.runId)
  if (!run) return res.sendStatus(404)
  res.json(view(run))
})
app.get("/scan/:runId", (req, res) => {
  const run = runs.get(req.params.runId)
  if (!run) return res.sendStatus(404)
  res.json({ scanResults: run.scanResults })
})
app.post(
  [
    "/scout/run",
    "/remediator/plan",
    "/gatekeeper/validate",
    "/report/generate",
    "/emergency-stop",
  ],
  async (req, res) => {
    const input = z
      .object({ runId: z.string().uuid(), plan: z.unknown().optional() })
      .safeParse(req.body)
    if (!input.success) return res.sendStatus(400)
    const run = runs.get(input.data.runId)
    if (!run) return res.sendStatus(404)
    if (run.status !== "running") return res.sendStatus(409)
    const extra: Record<string, unknown> = {}
    const now = new Date().toISOString()
    switch (req.path) {
      case "/scout/run": {
        const results = await scan()
        if (run.status !== "running") return res.sendStatus(409)
        run.scanResults = results
        extra.scanResults = results
        run.workflow = "TRIAGING"
        run.currentPhase = "scout"
        extra.findings = [...results.npmFindings, ...results.sonarqubeIssues]
        run.evidenceChain.addLink({
          id: crypto.randomUUID(),
          timestamp: now,
          type: "scout-decision",
          reference: "package-lock.json",
          description: `Found ${results.totalFindings} issues`,
        })
        break
      }
      case "/remediator/plan": {
        const plan = remediationPlanSchema.safeParse(input.data.plan)
        if (!plan.success) return res.sendStatus(400)
        extra.plan = plan.data
        run.workflow = "PLANNED"
        run.currentPhase = "remediator"
        break
      }
      case "/gatekeeper/validate": {
        const patch = z
          .object({ commitSha: z.string(), diff: z.string() })
          .safeParse(req.body)
        if (!patch.success) return res.sendStatus(400)
        const result = await verifyPatch(patch.data.commitSha, patch.data.diff)
        if (run.status !== "running") return res.sendStatus(409)
        run.workflow = result.valid ? "VERIFIED" : "BLOCKED"
        run.currentPhase = "gatekeeper"
        Object.assign(extra, result)
        run.evidenceChain.addLink({
          id: crypto.randomUUID(),
          timestamp: now,
          type: "verification-result",
          reference: patch.data.commitSha,
          description: run.workflow,
        })
        break
      }
      case "/report/generate":
        run.workflow = "REPORTED"
        run.status = "completed"
        run.currentPhase = "report"
        extra.report = {
          ...view(run).metadata,
          shiftStart: run.createdAt,
          shiftEnd: now,
          unattendedRuntime: Date.now() - Date.parse(run.createdAt),
          links: run.evidenceChain,
        }
        break
      case "/emergency-stop":
        run.status = "cancelled"
        run.workflow = "CANCELLED"
    }
    run.updatedAt = new Date().toISOString()
    io.emit("state-updated", view(run))
    res.json({ ...view(run), ...extra })
  },
)
const failure: express.ErrorRequestHandler = (_err, _req, res, _next) => {
  void _next
  res.status(500).json({ error: "Operation failed" })
}
app.use(failure)
server.listen(Number(process.env.PORT ?? 3000), "127.0.0.1")
export { app, server }
