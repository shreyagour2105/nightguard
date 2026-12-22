# NightGuard

**An autonomous, crash-resilient security maintenance team that monitors authorised GitHub repositories overnight, discovers dependency vulnerabilities and SonarQube findings, proposes minimal safe fixes, verifies those fixes, and delivers evidence-backed pull requests and an actionable morning security report.**

## Fundamental Promise

> "We don't just find vulnerabilities. We deliver verified remediations while your engineering team sleeps."

## Problem

Engineering teams spend significant time manually monitoring repositories for dependency vulnerabilities, SonarQube issues, and security advisories. This monitoring rarely happens overnight, leaving critical vulnerabilities unaddressed for extended periods.

## Solution

NightGuard runs as an autonomous overnight process that:
- Discovers dependency vulnerabilities via `npm audit` and SonarQube findings
- Proposes minimal safe fixes through Tirion (headless code modification)
- Verifies patches through independent validation (re-running scanners, lint, build, tests)
- Generates evidence-backed pull requests with full audit trails
- Produces a morning security report with measurable outcomes

## Architecture

NightGuard implements a three-agent multi-agent architecture coordinated through the **Omega** durable workflow engine:

### Agent 01 — Scout
- Inspects authorised repositories on a schedule
- Runs `npm audit` and retrieves SonarQube findings
- Normalises findings into structured records
- Deduplicates repeated advisories
- Identifies available fixed versions
- Produces a bounded remediation plan

### Agent 02 — Remediator
- Receives Scout's validated remediation plan
- Creates isolated Git worktrees
- Invokes Tirion in headless mode with narrowly scoped instructions
- Captures redacted execution output and session evidence
- Generates the smallest safe dependency or code patch

### Agent 03 — Gatekeeper
- Validates proposed patches independently
- Runs package installation under safe isolation
- Re-runs vulnerability scanner
- Runs lint, build, type checking and tests
- Compares findings before and after the patch
- Inspects changed files against an allowlist
- Retrieves authentic SonarQube analysis results
- Opens a clearly labelled pull request only when policy permits

## Key Features

- **Omega Multi-Agent Coordination**: Three specialised agents (Scout, Remediator, Gatekeeper) working through Omega's durable workflow engine
- **Tirion Integration**: All code modifications go through Tirion's documented headless interface
- **SonarQube Cloud Integration**: Real SonarQube analysis informs agent decisions and quality gate validation
- **Crash-Safe Recovery**: Omega's checkpoint APIs ensure recovery after SIGTERM/SIGKILL without duplicate side effects
- **Evidence Chain**: Every remediation links: Advisory → Scout decision → Remediation plan → Tirion session → Git diff → Verification results → SonarQube analysis → Pull request → Morning report
- **State Machine**: Durable workflow state machine with 20+ states including QUEUED, DISCOVERING, TRIAGING, PLANNED, WORKTREE_READY, TIRION_RUNNING, PATCH_GENERATED, VERIFYING, SONAR_PENDING, VERIFIED, PR_CREATED, REPORTED, and recovery states

## Quick Start

```bash
# Clone and install
git clone https://github.com/shreyagour2105/nightguard.git
cd nightguard
npm install

# Start a shift (API)
npm run start:api

# Access the web dashboard at http://localhost:3000
# Connect to a running shift via the run ID
```

## Documentation

- [Architecture](docs/architecture.md)
- [Threat Model](docs/threat-model.md)
- [Tirion Integration](docs/tirion-integration.md)
- [Omega Integration](docs/omega-integration.md)
- [Judging Evidence](docs/judging-evidence.md)

## License

MIT
