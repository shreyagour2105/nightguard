// packages/agents/src/index.ts
// Core agent definitions and base classes for NightGuard's multi-agent architecture

import { defineWorkflow, Schema, TaggedSchema } from "@future-agi/omega-core"
import { createClient } from "@future-agi/omega-sdk"
import { createMemory } from "@future-agi/omega-memory"
import { z } from "zod"

// ---------------------------------------------------------------------------
// Shared schema primitives used across all agents
// ---------------------------------------------------------------------------

export const runIdSchema = z.string().uuid()
export const attemptIdSchema = z.string().uuid()
export const commitShaSchema = z.string().length(40).regex(/^[0-9a-f]+$/)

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

export const workflowStateSchema: Schema<WorkflowState> = z.enum([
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
  protected readonly omega: ReturnType<typeof createClient>
  protected readonly memory: ReturnType<typeof createMemory>

  protected constructor(
    runId: string,
    taskId: string,
    attemptId: string,
    workflow: WorkflowState,
    omega: ReturnType<typeof createClient>,
    memory: ReturnType<typeof createMemory>,
  ) {
    this.runId = runId
    this.taskId = taskId
    this.attemptId = attemptId
    this.workflow = workflow
    this.omega = omega
    this.memory = memory

    // Persistent checkpoint on initialization
    this.persistCheckpoint()
  }

  protected abstract async defineStep(): Promise<TaggedSchema<any>>

  protected abstract async executeStep(
    input: z.infer<ReturnType<typeof this.defineStep>>,
  ): Promise<any>

  private async persistCheckpoint(): Promise<void> {
    await this.memory.write({
      runId: this.runId,
      taskId: this.taskId,
      attemptId: this.attemptId,
      workflow: this.workflow,
      metadata: {
        runId: this.runId,
        taskId: this.taskId,
        attemptId: this.attemptId,
        timestamp: new Date().toISOString(),
        workflow: this.workflow,
      },
    })
  }

  public async run(): Promise<void> {
    try {
      const step = await this.defineStep()
      const input = await this.omega.read(step.schema, this.metadata)
      const result = await this.executeStep(input)
      await this.memory.write({
        runId: this.runId,
        taskId: this.taskId,
        attemptId: this.attemptId,
        workflow: this.workflow,
        result,
      })
    } catch (error) {
      await this.handleError(error)
    }
  }

  protected abstract async handleError(error: any): Promise<void>
}

// ---------------------------------------------------------------------------
// Scout Agent - Discovers vulnerabilities and SonarQube findings
// ---------------------------------------------------------------------------

export class ScoutAgent extends BaseAgent {
  protected async defineStep(): Promise<TaggedSchema<any>> {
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
    repositories: { owner: string; name: string; allowlist?: string }[]
    scanDepth: "light" | "medium" | "deep"
  }): Promise<ScoutFindings[]> {
    const findings: ScoutFindings[] = []

    for (const repo of input.repositories) {
      // Run npm audit on the repository
      const npmFindings = await this.runNpmAudit(repo.owner, repo.name)
      findings.push(...npmFindings)

      // Retrieve SonarQube findings if configured
      const sonarqubeFindings = await this.runSonarQubeScan(repo.owner, repo.name)
      findings.push(...sonarqubeFindings)
    }

    // Deduplicate repeated advisories
    const deduplicated = this.deduplicateFindings(findings)

    return deduplicated
  }

  private async runNpmAudit(owner: string, name: string): Promise<ScoutFindings[]> {
    // Run npm audit and parse results
    return [] // Placeholder - actual implementation would call npm audit
  }

  private async runSonarQubeScan(owner: string, name: string): Promise<ScoutFindings[]> {
    // Run SonarQube analysis and parse results
    return [] // Placeholder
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

  protected async handleError(error: any): Promise<void> {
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
  protected async defineStep(): Promise<TaggedSchema<any>> {
    return {
      name: "remediator",
      schema: z.object({
        plan: remediationPlanSchema,
        tirionConfig: z.object({
          timeoutMs: z.number().default(300000),
          worktree: z.string(),
          allowNetwork: z.array(z.string()).default([]),
        }),
      }),
    }
  }

  protected async executeStep(input: {
    plan: z.infer<typeof remediationPlanSchema>
    tirionConfig: z.infer<typeof input.tirionConfig>
  }): Promise<{ diff: string; commitSha: string }> {
    // Create isolated worktree
    await this.createWorktree(input.plan.branchName)

    // Invoke Tirion in headless mode
    const tirionResult = await this.invokeTirion(input.plan.tirionPrompt, {
      timeoutMs: input.tirionConfig.timeoutMs,
      worktree: input.tirionConfig.worktree,
    })

    // Parse the Git diff from Tirion's output
    const diff = this.parseTirionDiff(tirionResult.stdout)
    const commitSha = this.extractCommitSha(tirionResult.stdout)

    // Persist the diff and commit
    await this.persistCheckpoint({
      ...this.metadata,
      workflow: "PATCH_GENERATED",
    })

    return { diff, commitSha }
  }

  private async createWorktree(branchName: string): Promise<void> {
    // Create an isolated Git worktree for the remediation
    // Implementation would use `git worktree add`
  }

  private async invokeTirion(
    prompt: string,
    config: { timeoutMs: number; worktree: string },
  ): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    // Invoke Tirion CLI in headless mode
    // Implementation would use `tirion --headless ...`
    return { stdout: "", stderr: "", exitCode: 0 }
  }

  private parseTirionDiff(stdout: string): string {
    // Parse the Git diff from Tirion's structured output
    return stdout
  }

  private extractCommitSha(stdout: string): string {
    // Extract commit SHA from Tirion output
    return ""
  }

  protected async handleError(error: any): Promise<void> {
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
  protected async defineStep(): Promise<TaggedSchema<any>> {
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
    const issues: string[] = []

    // Run package installation under safe isolation
    const installResult = await this.runSafeInstall(input.commitSha)
    if (!installResult.success) {
      issues.push("Package installation failed")
    }

    // Re-run vulnerability scanner
    const scanResult = await this.runScanner(input.commitSha)
    if (scanResult.hasNewFindings) {
      issues.push("New vulnerabilities introduced")
    }

    // Run lint, build, type checking and tests
    const validation = await this.runValidationSuite(input.commitSha)
    if (!validation.allPassed) {
      issues.push(...validation.failedSteps)
    }

    // Inspect changed files against allowlist
    const allowlistViolation = this.checkAllowlist(input.diff)
    if (allowlistViolation) {
      issues.push("Changed files outside allowlist")
    }

    // Retrieve authentic SonarQube analysis results
    const sonarResult = await this.checkSonarQube(input.commitSha)
    if (sonarResult.hasRegressions) {
      issues.push("SonarQube regressions detected")
    }

    const valid = issues.length === 0

    await this.persistCheckpoint({
      ...this.metadata,
      workflow: valid ? "VERIFIED" : "BLOCKED",
    })

    return { valid, issues }
  }

  private async runSafeInstall(commitSha: string): Promise<{ success: boolean }> {
    // Run npm install under safe isolation
    return { success: true }
  }

  private async runScanner(commitSha: string): Promise<{ hasNewFindings: boolean }> {
    // Re-run vulnerability scanner
    return { hasNewFindings: false }
  }

  private async runValidationSuite(commitSha: string): Promise<{ allPassed: boolean; failedSteps: string[] }> {
    // Run lint, build, type checking and tests
    return { allPassed: true, failedSteps: [] }
  }

  private checkAllowlist(diff: string): boolean {
    // Inspect changed files against allowlist
    return false
  }

  private async checkSonarQube(commitSha: string): Promise<{ hasRegressions: boolean }> {
    // Check SonarQube analysis
    return { hasRegressions: false }
  }

  protected async handleError(error: any): Promise<void> {
    await this.persistCheckpoint({
      ...this.metadata,
      workflow: "BLOCKED",
      errorClassification: "recoverable",
    })
  }
}

// Export types and schemas for use across the monorepo
export type {
  WorkflowState,
  BaseRunMetadata,
  ScoutFindings,
  RemediationPlan,
  TirionSession,
}
