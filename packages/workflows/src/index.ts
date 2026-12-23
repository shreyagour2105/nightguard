// packages/workflows/src/index.ts
// Durable workflow engine and state machine for NightGuard's crash-safe agent execution

import type { NightGuardContext } from "./workflow.js"
type Context = NightGuardContext & {
  memory: { write(value: unknown): Promise<void> }
}
type Event = Pick<WorkflowTransition, "phase" | "triggeredBy">
type State = {
  exit?: (ctx: Context) => Promise<void>
  entry?: (ctx: Context) => Promise<void>
  on?: Record<
    string,
    { target: WorkflowState; cond?: (ctx: Context, event: Event) => boolean }
  >
  type?: string
}
type Definition = {
  id: string
  version: string
  initialState: WorkflowState
  states: Partial<Record<WorkflowState, State>>
  transition: (
    ctx: Context,
    event: Event,
    from: WorkflowState,
    to: WorkflowState,
  ) => Promise<boolean>
  checkpoints: {
    onEnter: (ctx: Context, state: WorkflowState) => Promise<void>
  }
}
import { z } from "zod"
import {
  WorkflowState,
  BaseRunMetadata,
  baseRunMetadataSchema,
} from "@nightguard/agents"

// ---------------------------------------------------------------------------
// Workflow state machine definitions
// ---------------------------------------------------------------------------

export const ALL_STATES = [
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
] as const

export type WorkflowPhase = "scout" | "remediator" | "gatekeeper" | "report"

export interface WorkflowTransition {
  from: WorkflowState
  to: WorkflowState
  phase: WorkflowPhase
  triggeredBy: "scout" | "remediator" | "gatekeeper" | "system"
  timestamp: string
  attemptId: string
}

export const workflowTransitionSchema = z.object({
  from: z.enum(ALL_STATES),
  to: z.enum(ALL_STATES),
  phase: z.enum(["scout", "remediator", "gatekeeper", "report"]),
  triggeredBy: z.enum(["scout", "remediator", "gatekeeper", "system"]),
  timestamp: z.string().datetime(),
  attemptId: z.string().uuid(),
})

export interface CheckpointRecord {
  runId: string
  taskId: string
  attemptId: string
  workflow: WorkflowState
  phase: WorkflowPhase
  timestamp: string
  metadata: BaseRunMetadata
  inputSnapshot: unknown
  outputSnapshot: unknown
}

export const checkpointRecordSchema = z.object({
  runId: z.string().uuid(),
  taskId: z.string().uuid(),
  attemptId: z.string().uuid(),
  workflow: z.enum(ALL_STATES),
  phase: z.enum(["scout", "remediator", "gatekeeper", "report"]),
  timestamp: z.string().datetime(),
  metadata: baseRunMetadataSchema,
  inputSnapshot: z.any(),
  outputSnapshot: z.any(),
})

// ---------------------------------------------------------------------------
// Durable workflow definition with Omega
// ---------------------------------------------------------------------------

export function createNightGuardWorkflow(
  runId: string,
  taskId: string,
  attemptId: string,
): Definition {
  return {
    id: `nightguard-${runId}`,
    version: "0.1.0",

    // Initial state and transition logic
    initialState: "QUEUED",

    states: {
      QUEUED: {
        on: {
          DISCOVERING: {
            target: "DISCOVERING",
            cond: (context) => {
              // Validate we have repositories configured
              return context.repositories.length > 0
            },
          },
        },
      },

      DISCOVERING: {
        entry: async (context) => {
          // Persist initial checkpoint
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "DISCOVERING",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "DISCOVERING",
            },
          })
        },

        on: {
          TRIAGING: {
            target: "TRIAGING",
            cond: (context) => {
              // Transition after findings are triaged
              return context.findings.length > 0
            },
          },
          ERROR: {
            target: "FAILED",
            cond: (context) => context.hasCriticalError,
          },
        },
      },

      TRIAGING: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "TRIAGING",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "TRIAGING",
            },
          })
        },

        on: {
          PLANNED: {
            target: "PLANNED",
            cond: (context) => {
              // Transition after remediation plan is generated
              return context.selectedFinding !== null
            },
          },
          ERROR: {
            target: "FAILED",
          },
        },
      },

      PLANNED: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "PLANNED",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "PLANNED",
            },
          })
        },

        on: {
          WORKTREE_READY: {
            target: "WORKTREE_READY",
          },
          ERROR: {
            target: "FAILED",
          },
        },
      },

      WORKTREE_READY: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "WORKTREE_READY",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "WORKTREE_READY",
            },
          })
        },

        on: {
          TIRION_RUNNING: {
            target: "TIRION_RUNNING",
          },
          ERROR: {
            target: "FAILED",
          },
        },
      },

      TIRION_RUNNING: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "TIRION_RUNNING",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "TIRION_RUNNING",
            },
          })
        },

        on: {
          PATCH_GENERATED: {
            target: "PATCH_GENERATED",
          },
          ERROR: {
            target: "RETRY_PENDING",
            cond: (context) => context.retryCount < context.maxRetries,
          },
        },
      },

      PATCH_GENERATED: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "PATCH_GENERATED",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "PATCH_GENERATED",
            },
          })
        },

        on: {
          VERIFYING: {
            target: "VERIFYING",
          },
          ERROR: {
            target: "RETRY_PENDING",
          },
        },
      },

      VERIFYING: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "VERIFYING",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "VERIFYING",
            },
          })
        },

        on: {
          SONAR_PENDING: {
            target: "SONAR_PENDING",
          },
          VERIFIED: {
            target: "VERIFIED",
          },
          ERROR: {
            target: "RETRY_PENDING",
          },
        },
      },

      SONAR_PENDING: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "SONAR_PENDING",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "SONAR_PENDING",
            },
          })
        },

        on: {
          VERIFIED: {
            target: "VERIFIED",
          },
          ERROR: {
            target: "RETRY_PENDING",
          },
        },
      },

      VERIFIED: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "VERIFIED",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "VERIFIED",
            },
          })
        },

        on: {
          PR_CREATED: {
            target: "PR_CREATED",
          },
          ERROR: {
            target: "WAITING_FOR_REVIEW",
          },
        },
      },

      PR_CREATED: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "PR_CREATED",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "PR_CREATED",
            },
          })
        },

        on: {
          REPORTED: {
            target: "REPORTED",
          },
          ERROR: {
            target: "REPORTED",
          },
        },
      },

      REPORTED: {
        // Final state - workflow complete
        exit: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "REPORTED",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "REPORTED",
            },
          })
        },
      },

      // Error/recovery states
      RETRY_PENDING: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "RETRY_PENDING",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "RETRY_PENDING",
            },
          })
        },

        on: {
          DISCOVERING: {
            target: "DISCOVERING",
            cond: (context) => context.retryPhase === "scout",
          },
          TIRION_RUNNING: {
            target: "TIRION_RUNNING",
            cond: (context) => context.retryPhase === "remediator",
          },
        },
      },

      WAITING_FOR_REVIEW: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "WAITING_FOR_REVIEW",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "WAITING_FOR_REVIEW",
            },
          })
        },
      },

      BLOCKED: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "BLOCKED",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "BLOCKED",
            },
          })
        },

        on: {
          RETRY: {
            target: "RETRY_PENDING",
          },
        },
      },

      FAILED: {
        // Terminal error state
        exit: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "FAILED",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "FAILED",
            },
          })
        },
      },

      REJECTED: {
        // Terminal rejection state
        exit: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "REJECTED",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "REJECTED",
            },
          })
        },
      },

      CANCELLED: {
        // Terminal cancelled state
        exit: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "CANCELLED",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "CANCELLED",
            },
          })
        },
      },

      RECOVERING: {
        entry: async (context) => {
          await context.memory.write({
            runId,
            taskId,
            attemptId,
            workflow: "RECOVERING",
            metadata: {
              runId,
              taskId,
              attemptId,
              timestamp: new Date().toISOString(),
              workflow: "RECOVERING",
            },
          })
        },

        on: {
          DISCOVERING: {
            target: "DISCOVERING",
            cond: (context) => context.recoveryPhase === "scout",
          },
          TIRION_RUNNING: {
            target: "TIRION_RUNNING",
            cond: (context) => context.recoveryPhase === "remediator",
          },
        },
      },
    },

    // Persist transitions on every state change
    transition: async (context, event, from, to) => {
      const transition: WorkflowTransition = {
        from,
        to,
        phase: event.phase,
        triggeredBy: event.triggeredBy,
        timestamp: new Date().toISOString(),
        attemptId: context.attemptId,
      }

      // Record the transition
      context.transitions.push(transition)

      // Persist checkpoint after transition
      await context.memory.write({
        runId,
        taskId,
        attemptId,
        workflow: to,
        metadata: {
          runId,
          taskId,
          attemptId,
          timestamp: new Date().toISOString(),
          workflow: to,
        },
      })

      return true
    },

    // Persist checkpoints at key points
    checkpoints: {
      onEnter: async (context, stateName) => {
        const checkpoint: CheckpointRecord = {
          runId,
          taskId,
          attemptId,
          workflow: stateName,
          phase: context.currentPhase,
          timestamp: new Date().toISOString(),
          metadata: {
            runId,
            taskId,
            attemptId,
            timestamp: new Date().toISOString(),
            workflow: stateName,
          },
          inputSnapshot: { ...context, checkpoints: [], memory: undefined },
          outputSnapshot: context.lastOutput,
        }

        context.checkpoints.push(checkpoint)

        await context.memory.write({
          runId,
          taskId,
          attemptId,
          workflow: stateName,
          checkpoint,
        })
      },
    },
  }
}

export class WorkflowEngine {
  constructor(
    readonly definition: Definition,
    readonly context: Context,
    public state: WorkflowState = "QUEUED",
  ) {}
  async advance(name: string, event: Event) {
    const { states, transition, checkpoints } = this.definition
    const edge = states[this.state]?.on?.[name]
    if (!edge || (edge.cond && !edge.cond(this.context, event)))
      throw Error("Transition denied")
    await states[this.state]?.exit?.(this.context)
    await states[edge.target]?.entry?.(this.context)
    await transition(this.context, event, this.state, edge.target)
    await checkpoints.onEnter(this.context, edge.target)
    this.state = edge.target
  }
}
