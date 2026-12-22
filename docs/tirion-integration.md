# Tirion Integration

## Overview

NightGuard uses Tirion as its primary coding agent for headless code modification. The Remediator agent invokes Tirion to generate dependency patches based on Scout's validated remediation plan.

## Integration Points

### Tirion Adapter

The Tirion adapter (in `@nightguard/agents`) is responsible for:

1. **Executable Resolution** — Locates the installed `tirion` binary
2. **Structured Arguments** — Runs Tirion with structured CLI arguments (no shell interpretation)
3. **Worktree Scope** — Runs in the isolated Git worktree as its working directory
4. **Strict Timeouts** — Applies execution timeout to prevent runaway processes
5. **Output Capture** — Captures stdout and stderr safely
6. **Session ID Preservation** — Preserves Tirion session identifiers
7. **Exit Code Handling** — Handles documented Tirion exit codes
8. **Output Redaction** — Redacts sensitive output before persistence
9. **Budget & Retry Limits** — Enforces token budget and retry limits

## Tirion Headless Configuration

Tirion is invoked in headless mode with:

```bash
tirion --headless \
  --worktree <path> \
  --prompt <remediation prompt> \
  --timeout <milliseconds> \
  --allow-files <allowlist> \
  --budget <tokens> \
  --retry <max attempts>
```

## Remediation Prompt Structure

Each prompt sent to Tirion contains:

- Advisory evidence (advisory ID, severity, description)
- Affected dependency (package name, current version, target version)
- Allowed files (strictly limited set)
- Required test commands
- Acceptance conditions (pass tests, lint, type check, no breaking changes)
- Prohibition against unrelated modifications
- Security boundaries

## Verification Policy

Tirion's output is **not** treated as proof of validation. The Gatekeeper independently:

1. Re-runs `npm audit` on the patched code
2. Runs lint, build, type checking and tests
3. Compares findings before and after the patch
4. Inspects changed files against an allowlist
5. Retrieves authentic SonarQube analysis results

## Known Limitations

- Tirion headless mode requires interactive authentication setup
- Timeout values depend on repository size and complexity
- Output redaction may not catch all credential patterns in custom formats
