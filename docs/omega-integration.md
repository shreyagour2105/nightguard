# Omega Integration

## Overview

NightGuard uses **Omega** by Future AGI for durable workflow execution, multi-agent coordination, persistent checkpoints, background workers, scheduled execution, recovery, event callbacks, and execution traces.

## Omega Components Used

| Component | Purpose |
|-----------|---------|
| `@future-agi/omega-core` | Durable workflow engine, state machines, checkpoints, agent definitions |
| `@future-agi/omega-sdk` | Client SDK for Omega operations, memory persistence |
| `@future-agi/omega-memory` | Durable memory store for checkpoint data |

## Agent Definitions

Omega defines the three agents:

- **Scout Agent** — Discovers findings and triages remediation candidates
- **Remediator Agent** — Creates patches via Tirion headless invocation
- **Gatekeeper Agent** — Independently validates patches

## Durable Workflow

NightGuard uses Omega's durable workflow API for:

- Stable workflow identity (`nightguard-{runId}`)
- Persistent checkpoints at every state transition
- Recovery from SIGTERM/SIGKILL via checkpoint replay
- Bounded retries with exponential backoff
- Worker lease / single-owner mechanism
- Atomic checkpoint writes

## Checkpoint Persistence

Checkpoints are written at:

- Every workflow state transition
- Every agent step completion
- Before every external side effect (PR creation, patch commit)

## Recovery

Recovery mechanics:

- Atomic checkpoint writes to prevent corrupted state
- Worker restart reads last durable checkpoint
- Completed steps are not repeated
- No duplicate branch, commit, or PR creation
- Interruption reconciliation between crash and restart

## Known Limitations

- Recovery test requires SIGKILL experiment on live process
- Crash window handling: external side effect succeeded but acknowledgement not persisted
