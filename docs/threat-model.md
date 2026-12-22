# NightGuard Threat Model

## Overview

This document outlines threats to NightGuard and the controls implemented to mitigate them.

## Threat Categories

### 1. Malicious Repository Content

**Threat:** A repository under NightGuard control may contain malicious code or instructions designed to subvert NightGuard's remediation logic.

**Controls:**
- Repository allowlist — only authorised repositories are scanned
- Tirion runs in isolated worktrees with narrow workspace permissions
- Git diffs inspected against an allowlist before acceptance
- No inherited access to sensitive home-directory files

### 2. Prompt Injection in Source Code

**Threat:** README files, issues, or source code could contain text designed to manipulate Tirion into making unsafe changes.

**Controls:**
- Separation of trusted agent instructions from repository text
- Tirion prompts contain security boundaries and prohibition clauses
- Tirion output treated as unverified until Gatekeeper validation

### 3. Malicious Dependency Metadata

**Threat:** Compromised npm packages or malicious dependency metadata could lead to installing malicious code.

**Controls:**
- Package provenance inspection where supported
- Verify proposed versions using official package metadata
- Never use `npm audit fix --force`
- Isolated validation environments with sandboxed `npm install`

### 4. Path Traversal & Command Injection

**Threat:** Tirion or agent-generated commands could escape the worktree boundary.

**Controls:**
- Canonical path validation — all paths resolved relative to the worktree root
- Tirion adapter avoids shell interpretation of untrusted input
- Strict execution timeouts enforced

### 5. Credential Leakage

**Threat:** GitHub tokens, SonarQube keys, or other credentials could be exposed in logs or source code.

**Controls:**
- Environment variables or supported credential stores
- `.env.example` containing names only (no values)
- Log redaction using tested redaction utilities
- Secret scan before every publication
- Never print full provider keys

### 6. Excessive GitHub Permissions

**Threat:** Over-permissioned GitHub credentials could be used to modify unintended repositories.

**Controls:**
- Least-privilege credentials
- Restrict writes to authorised repositories only
- Never automatically merge pull requests by default
- Never modify repository security settings as part of remediation

### 7. Unsafe Model Recommendations

**Threat:** Tirion could suggest installing malicious packages or modifying unrelated files.

**Controls:**
- Structured agent output validated against strict Zod schemas
- Treats all retrieved content as untrusted data
- Deterministic action policy outside the LLM
- Restrict tool permissions per agent

### 8. Duplicate External Operations After Crashes

**Threat:** After a crash (SIGTERM/SIGKILL), restarting could duplicate already-completed external operations (e.g., creating a second PR).

**Controls:**
- Idempotent external side effects (deterministic branch names, PR deduplication)
- Reconcile completed external operations before replay
- Durable state machine with checkpoint persistence
- Stable workflow identity

### 9. Denial of Service

**Threat:** Malicious packages or runaway processes could exhaust system resources.

**Controls:**
- Bounded retries with exponential backoff and jitter
- Maximum runtime per job
- Maximum concurrent jobs
- Maximum patch size
- Strict timeouts on all subprocess operations

### 10. Unauthorised Dashboard Operations

**Threat:** Unauthenticated users could access operational controls via the frontend.

**Controls:**
- Authentication required for operational controls
- Worker admin endpoints never exposed publicly
- Rate limiting
- Appropriate security headers

## Residual Risks

- Prompt injection attempts not fully mitigated by prompt engineering alone — relies on Gatekeeper validation
- Compromised dependency releases may not be immediately detectable
- Crash recovery depends on Omega checkpoint correctness — tested but not formally verified

## Review

This threat model is reviewed at every major milestone and before each qualifying run.
