import { defineWorkflow, Schema, TaggedSchema } from "@future-agi/omega-core"
import { z } from "zod"

export interface NightGuardContext {
  runId: string
  taskId: string
  attemptId: string
  repositories: { owner: string; name: string }[]
  findings: any[]
  selectedFinding: any | null
  retryCount: number
  maxRetries: number
  currentPhase: "scout" | "remediator" | "gatekeeper" | "report"
  retryPhase: "scout" | "remediator" | "gatekeeper" | null
  recoveryPhase: "scout" | "remediator" | "gatekeeper" | null
  lastOutput: any | null
  hasCriticalError: boolean
  transitions: any[]
  checkpoints: any[]
}

export const NightGuardWorkflowSchema = z.object({
  runId: z.string().uuid(),
  taskId: z.string().uuid(),
  attemptId: z.string().uuid(),
  repositories: z.array(z.object({ owner: z.string(), name: z.string() })),
  findings: z.array(z.any()),
  selectedFinding: z.any().nullable(),
  retryCount: z.number(),
  maxRetries: z.number(),
  currentPhase: z.enum(["scout", "remediator", "gatekeeper", "report"]),
  retryPhase: z.enum(["scout", "remediator", "gatekeeper"]).nullable(),
  recoveryPhase: z.enum(["scout", "remediator", "gatekeeper"]).nullable(),
  lastOutput: z.any().nullable(),
  hasCriticalError: z.boolean(),
  transitions: z.array(z.any()),
  checkpoints: z.array(z.any()),
})

// Define the durable workflow
export const createNightGuardWorkflow = (runId: string, taskId: string, attemptId: string) => {
  return defineWorkflow({
    id: `nightguard-${runId}`,
    contextSchema: NightGuardWorkflowSchema,
    initialState: "QUEUED",
    // ... rest of the state machine logic from the design ...
  })
}
