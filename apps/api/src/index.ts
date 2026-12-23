// apps/api/src/index.ts
// Main API server for NightGuard - the worker process that runs autonomously

import express from "express"
import http from "http"
import { Server as SocketIOServer } from "socket.io"
import { z } from "zod"
import {
  SonarQubeClient,
  GitHubClient,
  generateScanReport,
  EvidenceChain,
  SonarQubeAnalysisStatus,
} from "@nightguard/integrations"
import {
  ScoutAgent,
  RemediatorAgent,
  GatekeeperAgent,
  WorkflowEngine,
  WorkflowState,
  BaseRunMetadata,
} from "@nightguard/agents"
import { runNpmAudit, parseLockfile } from "@nightguard/security"

// ---------------------------------------------------------------------------
// Express app setup
// ---------------------------------------------------------------------------

const app = express()
app.use(express.json())
app.use(express.urlencoded({ extended: true }))

// Security middleware
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff")
  res.setHeader("X-Frame-Options", "DENY")
  res.setHeader("X-XSS-Protection", "1; mode=block")
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin")
  next()
})

// ---------------------------------------------------------------------------
// Socket.IO for real-time state updates
// ---------------------------------------------------------------------------

let ioInstance: SocketIOServer | null = null

function initIO(io: SocketIOServer) {
  ioInstance = io
}

// ---------------------------------------------------------------------------
// In-memory run storage (in production, use Redis or Omega memory)
// ---------------------------------------------------------------------------

interface ActiveRun {
  runId: string
  taskId: string
  attemptId: string
  workflow: WorkflowState
  currentPhase: "scout" | "remediator" | "gatekeeper" | "report"
  status: "running" | "paused" | "completed" | "failed" | "cancelled"
  createdAt: string
  updatedAt: string
  metadata: BaseRunMetadata
  evidenceChain: EvidenceChain
}

const activeRuns = new Map<string, ActiveRun>()

// ---------------------------------------------------------------------------
// API Routes
// ---------------------------------------------------------------------------

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", timestamp: new Date().toISOString() })
})

// Start a new shift/workflow
app.post("/shift/start", async (req, res) => {
  try {
    const {
      taskId,
      repositories,
      sonarqubeToken,
      sonarqubeProject,
      gitHubToken,
    } = req.body

    const runId = crypto.randomUUID()
    const attemptId = crypto.randomUUID()

    // Initialize SonarQube client
    const sqClient = new SonarQubeClient({
      apiToken: sonarqubeToken,
      projectKey: sonarqubeProject,
    })

    // Initialize GitHub client
    const ghClient = new GitHubClient({
      owner: req.body.githubOwner || "",
      repo: req.body.githubRepo || "",
      apiToken: gitHubToken,
    })

    // Generate initial scan report
    const scanResults = await generateScanReport(
      req.body.repoRoot || ".",
      sonarqubeToken,
      sonarqubeProject
    )

    // Create evidence chain
    const evidenceChain = new EvidenceChain()
    evidenceChain.addLink({
      id: crypto.randomUUID(),
      type: "advisory",
      reference: "",
      description: "Initial scan started for NightGuard shift",
    })

    // Create the workflow engine
    const { createNightGuardWorkflow } = await import("@nightguard/workflows")
    const workflow = createNightGuardWorkflow(runId, taskId || "nightguard-default", attemptId)

    // Create agents
    const scoutAgent = new ScoutAgent(runId, taskId || "nightguard-default", attemptId, "QUEUED", workflow.omega, workflow.memory)
    const remediatorAgent = new RemediatorAgent(runId, taskId || "nightguard-default", attemptId, "QUEUED", workflow.omega, workflow.memory)
    const gatekeeperAgent = new GatekeeperAgent(runId, taskId || "nightguard-default", attemptId, "QUEUED", workflow.omega, workflow.memory)

    // Create workflow engine
    const engine = new WorkflowEngine(
      workflow.omega,
      workflow.memory,
      workflow,
      runId,
      taskId || "nightguard-default",
      attemptId
    )

    // Store the active run
    const activeRun: ActiveRun = {
      runId,
      taskId: taskId || "nightguard-default",
      attemptId,
      workflow: "QUEUED",
      currentPhase: "scout",
      status: "running",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: {
        runId,
        taskId: taskId || "nightguard-default",
        attemptId,
        timestamp: new Date().toISOString(),
        workflow: "QUEUED",
      },
      evidenceChain,
    }

    activeRuns.set(runId, activeRun)

    // Start the workflow
    await engine.start()

    // Update state
    activeRun.workflow = "DISCOVERING"
    activeRun.currentPhase = "scout"
    activeRun.updatedAt = new Date().toISOString()

    ioInstance?.emit("state-updated", {
      runId,
      workflow: "DISCOVERING",
      currentPhase: "scout",
      scanResults,
    })

    res.json({
      runId,
      status: "started",
      workflow: "DISCOVERING",
      currentPhase: "scout",
      scanResults,
      message: "NightGuard shift started successfully",
    })
  } catch (error) {
    console.error("Failed to start shift:", error)
    res.status(500).json({
      error: "Failed to start shift",
      details: error instanceof Error ? error.message : String(error),
    })
  }
})

// Get current shift state
app.get("/shift/:runId", (req, res) => {
  const run = activeRuns.get(req.params.runId)

  if (!run) {
    return res.status(404).json({ error: "Run not found" })
  }

  res.json({
    runId: run.runId,
    workflow: run.workflow,
    currentPhase: run.currentPhase,
    status: run.status,
    metadata: run.metadata,
    evidenceChain: run.evidenceChain.toJson(),
  })
})

// Get scan results
app.get("/scan/:runId", async (req, res) => {
  const run = activeRuns.get(req.params.runId)

  if (!run) {
    return res.status(404).json({ error: "Run not found" })
  }

  try {
    const scanResults = await generateScanReport(
      run.metadata?.repoRoot || ".",
      "",
      ""
    )

    res.json({ scanResults })
  } catch (error) {
    res.status(500).json({ error: "Failed to generate scan" })
  }
})

// Scout phase - discover findings
app.post("/scout/run", async (req, res) => {
  try {
    const { runId } = req.params
    const run = activeRuns.get(runId)

    if (!run) {
      return res.status(404).json({ error: "Run not found" })
    }

    // Run scout agent
    const { ScoutAgent } = await import("@nightguard/agents")
    const scoutAgent = new ScoutAgent(
      runId,
      run.taskId,
      run.attemptId,
      run.workflow,
      {} as any,
      {} as any
    )

    // Run discovery on configured repositories
    const input = {
      repositories: run.metadata.repositories || [],
      scanDepth: "medium",
    }

    const findings = await scoutAgent.executeStep(input)

    // Update the run state
    run.metadata = {
      ...run.metadata,
      workflow: "TRIAGING",
    }
    run.currentPhase = "scout"
    run.updatedAt = new Date().toISOString()
    run.evidenceChain.addLink({
      id: crypto.randomUUID(),
      type: "scout-decision",
      reference: "",
      description: `Scout discovered ${findings.length} findings`,
    })

    ioInstance?.emit("state-updated", {
      runId,
      workflow: "TRIAGING",
      currentPhase: "scout",
      findingCount: findings.length,
    })

    res.json({
      findings,
      workflow: "TRIAGING",
      message: `Scout completed discovery with ${findings.length} findings`,
    })
  } catch (error) {
    console.error("Scout run failed:", error)
    res.status(500).json({ error: "Scout run failed" })
  }
})

// Remediator phase - generate patch via Tirion
app.post("/remediator/plan", async (req, res) => {
  try {
    const { runId } = req.params
    const { finding, plan } = req.body

    const run = activeRuns.get(runId)

    if (!run) {
      return res.status(404).json({ error: "Run not found" })
    }

    // Create remediation plan
    const { remediationPlanSchema } = await import("@nightguard/agents")
    const validatedPlan = remediationPlanSchema.parse(plan)

    // Update run state
    run.workflow = "WORKTREE_READY"
    run.currentPhase = "remediator"
    run.updatedAt = new Date().toISOString()

    ioInstance?.emit("state-updated", {
      runId,
      workflow: "WORKTREE_READY",
      currentPhase: "remediator",
    })

    res.json({
      plan: validatedPlan,
      workflow: "WORKTREE_READY",
      message: "Remediation plan generated, ready for Tirion execution",
    })
  } catch (error) {
    console.error("Remediator plan generation failed:", error)
    res.status(500).json({ error: "Remediator plan generation failed" })
  }
})

// Gatekeeper phase - validate patch
app.post("/gatekeeper/validate", async (req, res) => {
  try {
    const { runId } = req.params
    const { diff, commitSha } = req.body

    const run = activeRuns.get(runId)

    if (!run) {
      return res.status(404).json({ error: "Run not found" })
    }

    // Run gatekeeper validation
    const { GatekeeperAgent } = await import("@nightguard/agents")
    const gatekeeperAgent = new GatekeeperAgent(
      runId,
      run.taskId,
      run.attemptId,
      run.workflow,
      {} as any,
      {} as any
    )

    const result = await gatekeeperAgent.executeStep({
      diff,
      commitSha,
      runValidation: true,
    })

    // Update run state
    run.workflow = result.valid ? "VERIFIED" : "BLOCKED"
    run.updatedAt = new Date().toISOString()

    ioInstance?.emit("state-updated", {
      runId,
      workflow: result.valid ? "VERIFIED" : "BLOCKED",
      valid: result.valid,
      issues: result.issues,
    })

    res.json({
      valid: result.valid,
      issues: result.issues,
      workflow: result.valid ? "VERIFIED" : "BLOCKED",
    })
  } catch (error) {
    console.error("Gatekeeper validation failed:", error)
    res.status(500).json({ error: "Gatekeeper validation failed" })
  }
})

// Report phase - generate morning report
app.post("/report/generate", async (req, res) => {
  try {
    const { runId } = req.params
    const run = activeRuns.get(runId)

    if (!run) {
      return res.status(404).json({ error: "Run not found" })
    }

    // Generate morning report
    const report = {
      shiftStart: run.metadata.timestamp,
      shiftEnd: new Date().toISOString(),
      unattendedRuntime: new Date().getTime() - new Date(run.metadata.timestamp).getTime(),
      repositoriesChecked: run.metadata.repositories?.length || 0,
      findingsDiscovered: run.evidenceChain.getLinksByType("scout-decision").length,
      uniqueRemediations: run.evidenceChain.getLinksByType("git-diff").length,
      failedAttempts: run.evidenceChain.getLinksByType("verification-result").filter(
        (l) => l.description.includes("failed")
      ).length,
      recoveryEvents: run.evidenceChain.getLinksByType("advisory").length,
      pendingHumanDecisions: 0,
      links: run.evidenceChain,
    }

    // Update run state
    run.workflow = "REPORTED"
    run.status = "completed"
    run.updatedAt = new Date().toISOString()

    ioInstance?.emit("state-updated", {
      runId,
      workflow: "REPORTED",
      status: "completed",
    })

    res.json({
      report,
      message: "Morning report generated successfully",
    })
  } catch (error) {
    console.error("Report generation failed:", error)
    res.status(500).json({ error: "Report generation failed" })
  }
})

// Emergency stop
app.post("/emergency-stop", (req, res) => {
  const { runId } = req.body

  const run = activeRuns.get(runId)

  if (!run) {
    return res.status(404).json({ error: "Run not found" })
  }

  run.status = "cancelled"
  run.workflow = "CANCELLED"
  run.updatedAt = new Date().toISOString()

  ioInstance?.emit("state-updated", {
    runId,
    workflow: "CANCELLED",
    status: "cancelled",
  })

  res.json({
    runId,
    status: "cancelled",
    message: "Emergency stop invoked",
  })
})

// ---------------------------------------------------------------------------
// Start HTTP server
// ---------------------------------------------------------------------------

const PORT = process.env.PORT || 3000
const server = http.createServer(app)

let socketIO: SocketIOServer
server.listen(PORT, () => {
  console.log(`NightGuard API server running on port ${PORT}`)
})

// Initialize Socket.IO after server starts
server.on("listening", () => {
  socketIO = new SocketIOServer(server, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"],
    },
  })
  initIO(socketIO)
})

export { app, server }
