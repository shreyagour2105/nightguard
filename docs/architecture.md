# NightGuard Architecture

## Overview

NightGuard is an autonomous, crash-resilient security maintenance system that:

1. Discovers dependency vulnerabilities using `npm audit` and SonarQube findings
2. Proposes minimal safe fixes by delegating code changes to Tirion (headless)
3. Verifies patches through independent Gatekeeper validation
4. Delivers evidence-backed pull requests and a morning security report

## Multi-Agent Architecture

The system implements three specialised agents coordinated through the **Omega** durable workflow engine.

### Agent 01 — Scout

**Responsibilities:**
- Inspect authorised repositories on a schedule
- Read package manifests and lockfiles
- Run real vulnerability scanning (`npm audit`)
- Retrieve relevant SonarQube findings
- Normalise findings into structured records
- Deduplicate repeated advisories
- Identify available fixed versions
- Assess remediation priority from verified evidence

**Inputs:** Repository list, npm audit output, SonarQube API responses
**Outputs:** Structured `ScoutFindings[]` records (deduplicated)

### Agent 02 — Remediator

**Responsibilities:**
- Receive Scout's validated remediation plan
- Create or reuse a dedicated isolated worktree
- Invoke Tirion in headless mode
- Pass narrowly scoped remediation instructions
- Capture redacted execution output and session evidence
- Inspect actual Git diffs
- Reject unrelated changes
- Generate the smallest safe dependency or code patch

**Inputs:** `RemediationPlan` (finding, target version, allowed files, test commands)
**Outputs:** Git diff, commit SHA, Tirion session evidence

### Agent 03 — Gatekeeper

**Responsibilities:**
- Validate the proposed patch independently
- Run package installation under safe isolation
- Re-run the vulnerability scanner
- Run lint, build, type checking and tests
- Compare findings before and after the patch
- Inspect changed files against an allowlist
- Retrieve authentic SonarQube analysis results
- Verify that results correspond to the correct branch and commit
- Reject patches with regressions or incomplete verification
- Open a clearly labelled pull request only when policy permits

**Inputs:** Patch (diff, commit SHA)
**Outputs:** Validation result (pass/fail with issue list)

## Workflow State Machine

The complete state machine:

```
QUEUED → DISCOVERING → TRIAGING → PLANNED → WORKTREE_READY → TIRION_RUNNING →
PATCH_GENERATED → VERIFYING → SONAR_PENDING → VERIFIED → PR_CREATED → REPORTED
```

Additional states: `RETRY_PENDING`, `WAITING_FOR_REVIEW`, `BLOCKED`, `FAILED`, `REJECTED`, `CANCELLED`, `RECOVERING`

## Evidence Chain

Every remediation produces an evidence chain:

```
Advisory → Scout decision → Remediation plan → Tirion session →
Git diff → Verification results → SonarQube analysis → Pull request → Morning report
```

## Package Structure

```
nightguard/
├── packages/
│   ├── agents/       # Agent definitions (Scout, Remediator, Gatekeeper)
│   ├── workflows/    # Durable workflow engine, checkpoints, recovery
│   ├── security/     # npm audit, SonarQube, vulnerability scanning
│   └── integrations/ # SonarQube Cloud, GitHub API clients
├── apps/
│   ├── api/          # Worker process (Express + Socket.IO)
│   └── web/          # React dashboard
├── scripts/          # Worker orchestration scripts
├── runs/            # Execution logs and evidence
└── docs/            # Documentation
```

## Key Technologies

- **Node.js 22.18+**
- **TypeScript** with strict mode
- **Omega** for durable workflow execution, agent handoffs, and checkpointing
- **Tirion** for headless code modification
- **SonarQube Cloud** for code quality analysis
- **GitHub Actions** for CI/CD
- **Vitest** for testing
- **Zod** for strict schema validation

## Security Architecture

See [Threat Model](threat-model.md) for the full threat model and controls.
