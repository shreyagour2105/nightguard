import { generateScanReport } from "@nightguard/security"
import { proposeLockUpdate, verifyPatch } from "./adapters.js"
// packages/agents/src/index.ts
// Core agent definitions and base classes for NightGuard's multi-agent architecture

type Step = { name: string; schema: z.ZodType }
type Checkpoints = { write(record: Record<string, unknown>): Promise<void> }
import { z } from "zod"

// ---------------------------------------------------------------------------
// Shared schema primitives used across all agents
// ---------------------------------------------------------------------------

export const runIdSchema = z.string().uuid()
export const attemptIdSchema = z.string().uuid()
export const commitShaSchema = z
  .string()
  .length(40)
  .regex(/^[0-9a-f]+$/)

// ---------------------------------------------------------------------------
// Central state machine for NightGuard workflow
// ---------------------------------------------------------------------------

export type WorkflowState =
  | "QUEUED"
  | "DISCOVERING"
  | "TRIAGING"
  | "PLANNED"
  | "WORKTREE_READY"
  | "TIRION_RUNNING"
  | "PATCH_GENERATED"
  | "VERIFYING"
  | "SONAR_PENDING"
  | "VERIFIED"
  | "PR_CREATED"
  | "REPORTED"
  | "RETRY_PENDING"
  | "WAITING_FOR_REVIEW"
  | "BLOCKED"
  | "FAILED"
  | "REJECTED"
  | "CANCELLED"
  | "RECOVERING"

export const workflowStateSchema: z.ZodType<WorkflowState> = z.enum([
  "QUEUED",
  "DISCOVERING",
  "TRIAGING",
  "PLANNED",
  "WORKTREE_READY",
  "TIRION_RUNNING",
  "PATCH_GENERATED",
  "VERIFYING",
  "SONAR_PENDING",
  "VERIFIED",
  "PR_CREATED",
  "REPORTED",
  "RETRY_PENDING",
  "WAITING_FOR_REVIEW",
  "BLOCKED",
  "FAILED",
  "REJECTED",
  "CANCELLED",
  "RECOVERING",
])

export interface BaseRunMetadata {
  runId: string
  taskId: string
  attemptId: string
  timestamp: string
  workflow: WorkflowState
  previousState?: WorkflowState
  errorClassification?: "recoverable" | "fatal" | "transient"
  idempotencyKey?: string
}

export const baseRunMetadataSchema = z.object({
  runId: z.string().uuid(),
  taskId: z.string().uuid(),
  attemptId: z.string().uuid(),
  timestamp: z.string().datetime(),
  workflow: workflowStateSchema,
  previousState: workflowStateSchema.optional(),
  errorClassification: z.enum(["recoverable", "fatal", "transient"]).optional(),
  idempotencyKey: z.string().optional(),
})

export interface ScoutFindings {
  id: string
  advisoryId: string
  severity: "critical" | "high" | "medium" | "low"
  packageName: string
  installedVersion: string
  fixedVersion: string | null
  ecosystem: "npm" | "yarn" | "pnpm"
  source: "npm-audit" | "sonarqube" | "github-advisory"
  title: string
  description: string
  url: string
  cve?: string
}

export const scoutFindingsSchema = z.object({
  id: z.string(),
  advisoryId: z.string(),
  severity: z.enum(["critical", "high", "medium", "low"]),
  packageName: z.string(),
  installedVersion: z.string(),
  fixedVersion: z.string().nullable(),
  ecosystem: z.enum(["npm", "yarn", "pnpm"]),
  source: z.enum(["npm-audit", "sonarqube", "github-advisory"]),
  title: z.string(),
  description: z.string(),
  url: z.string().url(),
  cve: z.string().nullable(),
})

export interface RemediationPlan {
  id: string
  finding: ScoutFindings
  targetVersion: string
  branchName: string
  tirionPrompt: string
  allowlistFiles: string[]
  prohibitedChanges: string[]
  acceptanceConditions: {
    passTests: boolean
    passLint: boolean
    passTypeCheck: boolean
    noBreakingChanges: boolean
  }
}

export const remediationPlanSchema = z.object({
  id: z.string(),
  finding: scoutFindingsSchema,
  targetVersion: z.string(),
  branchName: z.string(),
  tirionPrompt: z.string(),
  allowlistFiles: z.array(z.string()),
  prohibitedChanges: z.array(z.string()),
  acceptanceConditions: z.object({
    passTests: z.boolean(),
    passLint: z.boolean(),
    passTypeCheck: z.boolean(),
    noBreakingChanges: z.boolean(),
  }),
})

export interface TirionSession {
  id: string
  prompt: string
  workingDirectory: string
  sessionId: string
  exitCode: number | null
  stdout: string
  stderr: string
  durationMs: number
  evidencePath: string | null
}

export const tirionSessionSchema = z.object({
  id: z.string(),
  prompt: z.string(),
  workingDirectory: z.string(),
  sessionId: z.string(),
  exitCode: z.number().nullable(),
  stdout: z.string(),
  stderr: z.string(),
  durationMs: z.number(),
  evidencePath: z.string().nullable(),
})

// ---------------------------------------------------------------------------
// Agent base class with Omega integration
// ---------------------------------------------------------------------------

export abstract class BaseAgent {
  protected readonly runId: string
  protected readonly taskId: string
  protected readonly attemptId: string
  protected readonly workflow: WorkflowState
  protected readonly metadata: BaseRunMetadata
  protected readonly memory: Checkpoints

  public constructor(
    runId: string,
    taskId: string,
    attemptId: string,
    workflow: WorkflowState,
    memory: Checkpoints,
  ) {
    this.runId = runId
    this.taskId = taskId
    this.attemptId = attemptId
    this.workflow = workflow
    this.metadata = {
      runId,
      taskId,
      attemptId,
      workflow,
      timestamp: new Date().toISOString(),
    }
    this.memory = memory

    // Persistent checkpoint on initialization
  }

  protected abstract defineStep(): Step

  protected abstract executeStep(input: unknown): Promise<unknown>

  protected async persistCheckpoint(
    record: Record<string, unknown>,
  ): Promise<void> {
    await this.memory.write({
      runId: this.runId,
      taskId: this.taskId,
      attemptId: this.attemptId,
      workflow: this.workflow,
      ...record,
      metadata: {
        runId: this.runId,
        taskId: this.taskId,
        attemptId: this.attemptId,
        timestamp: new Date().toISOString(),
        workflow: this.workflow,
      },
    })
  }

  public async run(payload: unknown): Promise<unknown> {
    try {
      const step = this.defineStep()
      const input = step.schema.parse(payload)
      const result = await this.executeStep(input)
      await this.memory.write({
        runId: this.runId,
        taskId: this.taskId,
        attemptId: this.attemptId,
        workflow: this.workflow,
        result,
      })
      return result
    } catch (error) {
      await this.handleError()
      throw error
    }
  }

  protected abstract handleError(): Promise<void>
}

// ---------------------------------------------------------------------------
// Scout Agent - Discovers vulnerabilities and SonarQube findings
// ---------------------------------------------------------------------------

export class ScoutAgent extends BaseAgent {
  protected defineStep(): Step {
    return {
      name: "scout",
      schema: z.object({
        repositories: z.array(
          z.object({
            owner: z.string(),
            name: z.string(),
            allowlist: z.array(z.string()).optional(),
          }),
        ),
        scanDepth: z.enum(["light", "medium", "deep"]).default("medium"),
      }),
    }
  }

  protected async executeStep(input: {
    repositories: { owner: string; name: string; allowlist?: string[] }[]
    scanDepth: "light" | "medium" | "deep"
  }): Promise<ScoutFindings[]> {
    const [repo] = input.repositories
    if (
      !repo ||
      input.repositories.length !== 1 ||
      repo.owner + "/" + repo.name !== process.env.GITHUB_REPOSITORY
    )
      throw Error("Only the configured checkout is supported")
    const report = await generateScanReport(
      ".",
      process.env.SONAR_TOKEN ?? "",
      process.env.SONAR_PROJECT_KEY ?? "",
    )
    const findings: ScoutFindings[] = report.npmFindings.map((f) => ({
      ...f,
      source: "npm-audit",
      severity: f.severity === "info" ? "low" : f.severity,
      cve: f.cve ?? "",
    }))
    for (const issue of report.sonarqubeIssues)
      findings.push({
        id: issue.id,
        advisoryId: issue.rule,
        severity:
          issue.severity === "major"
            ? "high"
            : ["critical", "blocker"].includes(issue.severity)
              ? "critical"
              : "low",
        packageName: issue.component,
        installedVersion: "unknown",
        fixedVersion: null,
        ecosystem: "npm",
        source: "sonarqube",
        title: issue.rule,
        description: issue.text,
        url:
          "https://sonarcloud.io/issues?issues=" + encodeURIComponent(issue.id),
      })
    return this.deduplicateFindings(findings)
  }

  private deduplicateFindings(findings: ScoutFindings[]): ScoutFindings[] {
    const seen = new Set<string>()
    return findings.filter((f) => {
      const key = `${f.advisoryId}-${f.packageName}-${f.installedVersion}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  protected async handleError(): Promise<void> {
    await this.persistCheckpoint({
      ...this.metadata,
      workflow: "FAILED",
      errorClassification: "recoverable",
    })
  }
}

// ---------------------------------------------------------------------------
// Remediator Agent - Creates patches via Tirion
// ---------------------------------------------------------------------------

export class RemediatorAgent extends BaseAgent {
  protected defineStep(): Step {
    return {
      name: "remediator",
      schema: z.object({
        plan: remediationPlanSchema,
        tirionConfig: z.object({
          timeoutMs: z.number().int().positive().max(300000).default(300000),
          worktree: z.string(),
          allowNetwork: z.array(z.string()).default([]),
        }),
      }),
    }
  }

  protected async executeStep(input: {
    plan: z.infer<typeof remediationPlanSchema>
    tirionConfig: {
      timeoutMs: number
      worktree: string
      allowNetwork: string[]
    }
  }): Promise<{ diff: string; commitSha: string }> {
    const { plan, tirionConfig } = input
    if (
      tirionConfig.allowNetwork.length ||
      plan.allowlistFiles.length !== 1 ||
      plan.allowlistFiles[0] !== "package-lock.json" ||
      plan.finding.source !== "npm-audit"
    )
      throw Error("Unsupported remediation scope")
    const result = await proposeLockUpdate(
      plan.finding.packageName,
      plan.targetVersion,
      tirionConfig.timeoutMs,
    )
    await this.persistCheckpoint({
      workflow: "PATCH_GENERATED",
      commitSha: result.commitSha,
    })
    return result
  }

  protected async handleError(): Promise<void> {
    await this.persistCheckpoint({
      ...this.metadata,
      workflow: "RETRY_PENDING",
      errorClassification: "recoverable",
    })
  }
}

// ---------------------------------------------------------------------------
// Gatekeeper Agent - Validates patches independently
// ---------------------------------------------------------------------------

export class GatekeeperAgent extends BaseAgent {
  protected defineStep(): Step {
    return {
      name: "gatekeeper",
      schema: z.object({
        diff: z.string(),
        commitSha: commitShaSchema,
        runValidation: z.boolean().default(true),
      }),
    }
  }

  protected async executeStep(input: {
    diff: string
    commitSha: string
    runValidation: boolean
  }): Promise<{ valid: boolean; issues?: string[] }> {
    const result = await verifyPatch(input.commitSha, input.diff)
    await this.persistCheckpoint({
      workflow: result.valid ? "VERIFIED" : "BLOCKED",
    })
    return result
  }

  protected async handleError(): Promise<void> {
    await this.persistCheckpoint({
      ...this.metadata,
      workflow: "BLOCKED",
      errorClassification: "recoverable",
    })
  }
}

// Export types and schemas for use across the monorepo
export { verifyPatch, proposeLockUpdate } from "./adapters.js"
