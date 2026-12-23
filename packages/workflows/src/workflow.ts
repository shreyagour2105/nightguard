import { z } from "zod"

export interface NightGuardContext {
  runId: string
  taskId: string
  attemptId: string
  repositories: { owner: string; name: string }[]
  findings: unknown[]
  selectedFinding: unknown | null
  retryCount: number
  maxRetries: number
  currentPhase: "scout" | "remediator" | "gatekeeper" | "report"
  retryPhase: "scout" | "remediator" | "gatekeeper" | null
  recoveryPhase: "scout" | "remediator" | "gatekeeper" | null
  lastOutput: unknown | null
  hasCriticalError: boolean
  transitions: unknown[]
  checkpoints: unknown[]
}

export const NightGuardWorkflowSchema = z.object({
  runId: z.string().uuid(),
  taskId: z.string().uuid(),
  attemptId: z.string().uuid(),
  repositories: z.array(z.object({ owner: z.string(), name: z.string() })),
  findings: z.array(z.unknown()),
  selectedFinding: z.unknown().nullable(),
  retryCount: z.number(),
  maxRetries: z.number(),
  currentPhase: z.enum(["scout", "remediator", "gatekeeper", "report"]),
  retryPhase: z.enum(["scout", "remediator", "gatekeeper"]).nullable(),
  recoveryPhase: z.enum(["scout", "remediator", "gatekeeper"]).nullable(),
  lastOutput: z.unknown().nullable(),
  hasCriticalError: z.boolean(),
  transitions: z.array(z.unknown()),
  checkpoints: z.array(z.unknown()),
})

