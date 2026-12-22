// packages/security/src/index.ts
// Security scanning and vulnerability assessment tools for npm dependencies

import { z } from "zod"
import { execSync } from "child_process"
import { readFile } from "fs/promises"
import { join } from "path"
import axios from "axios"

// ---------------------------------------------------------------------------
// npm audit parsing and vulnerability report types
// ---------------------------------------------------------------------------

export interface NpmAuditFinding {
  id: string
  advisoryId: string
  severity: "critical" | "high" | "medium" | "low"
  packageName: string
  installedVersion: string
  fixedVersion: string | null
  title: string
  description: string
  url: string
  cve?: string
  ecosystem: "npm"
}

export const npmAuditFindingSchema = z.object({
  id: z.string(),
  advisoryId: z.string(),
  severity: z.enum(["critical", "high", "medium", "low"]),
  packageName: z.string(),
  installedVersion: z.string(),
  fixedVersion: z.string().nullable(),
  title: z.string(),
  description: z.string(),
  url: z.string().url(),
  cve: z.string().nullable(),
  ecosystem: z.literal("npm"),
})

export type SonarQubeIssue = {
  id: string
  rule: string
  severity: "blocker" | "critical" | "major" | "minor" | "info"
  component: string
  text: string
  file: string | null
  line: number | null
  status: "OPEN" | "CLOSED"
  componentUuid: string
}

export interface ScanResults {
  npmFindings: NpmAuditFinding[]
  sonarqubeIssues: SonarQubeIssue[]
  totalFindings: number
  criticalCount: number
  highCount: number
  mediumCount: number
  lowCount: number
}

export const scanResultsSchema = z.object({
  npmFindings: z.array(npmAuditFindingSchema),
  sonarqubeIssues: z.array(z.object({
    id: z.string(),
    rule: z.string(),
    severity: z.enum(["blocker", "critical", "major", "minor", "info"]),
    component: z.string(),
    text: z.string(),
    file: z.string().nullable(),
    line: z.number().nullable(),
    status: z.enum(["OPEN", "CLOSED"]),
    componentUuid: z.string(),
  })),
  totalFindings: z.number(),
  criticalCount: z.number(),
  highCount: z.number(),
  mediumCount: z.number(),
  lowCount: z.number(),
})

// ---------------------------------------------------------------------------
// Run npm audit and parse results
// ---------------------------------------------------------------------------

export async function runNpmAudit(
  repoRoot: string,
  options: { lockfile?: "package-lock.json" | "yarn.lock" | "pnpm-lockfile" } = {}
): Promise<NpmAuditFinding[]> {
  const lockfile = options.lockfile || "package-lock.json"

  try {
    // Run npm audit --json for machine-readable output
    const output = execSync(
      `npm audit --json --audit-level=high --scope=dev 2>&1`,
      {
        cwd: repoRoot,
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 120000, // 2 minute timeout
      }
    )

    const auditData = JSON.parse(output.toString())

    const findings: NpmAuditFinding[] = []

    // Parse npm audit results
    if (auditData.advisories) {
      for (const [advisoryId, advisory] of Object.entries(auditData.advisories)) {
        const severity = advisory.severity?.toLowerCase() as
          | "critical"
          | "high"
          | "medium"
          | "low"
        const pkgName = advisory.title?.match(/([a-zA-Z0-9\-\._]+)/)?.[0] || "unknown"
        const url = advisory.url || `https://github.com/advisories/${advisoryId}`

        // Try to find the affected package
        const affects = advisory.media?. || advisory.cves || {}

        findings.push({
          id: `npm-${advisoryId}`,
          advisoryId,
          severity,
          packageName: pkgName,
          installedVersion: "unknown", // Will be filled in by lockfile parsing
          fixedVersion: advisory.fixAvailable ? advisory.fixVersion?.replace(">= ", "") || null : null,
          title: advisory.title || `Vulnerability ${advisoryId}`,
          description: advisory.description || "",
          url,
          cve: advisory.cve ? advisory.cve[0]?.id || null : null,
        })
      }
    }

    // Also parse from npm audit's text output for package/version info
    if (auditData.metadata) {
      // Additional parsing logic here
    }

    return findings
  } catch (error) {
    // npm audit may return non-zero if vulnerabilities found, that's OK
    // But if there's a real error, log it
    console.error("npm audit failed:", error)
    return []
  }
}

// ---------------------------------------------------------------------------
// Parse package-lock.json for installed versions
// ---------------------------------------------------------------------------

export async function parseLockfile(
  repoRoot: string,
  lockfile: "package-lock.json" | "yarn.lock" | "pnpm-lockfile" = "package-lock.json"
): Promise<Map<string, string>> {
  const lockfilePath = join(repoRoot, lockfile)

  try {
    const content = await readFile(lockfilePath, "utf-8")
    const lockfileData = JSON.parse(content)
    const versions = new Map<string, string>()

    if (lockfileData.lockfileDependencies) {
      // pnpm lockfile format
      for (const [name, dep] of Object.entries(lockfileData.lockfileDependencies)) {
        versions.set(name, dep.version || "unknown")
      }
    } else if (lockfileData.dependencies) {
      // npm/yarn lockfile format
      const deps = lockfileData.dependencies || {}
      for (const [name, dep] of Object.entries(deps)) {
        if (typeof dep === "object" && dep !== null) {
          versions.set(name, dep.version || "unknown")
        }
      }
    }

    return versions
  } catch (error) {
    console.error(`Failed to parse ${lockfile}:`, error)
    return new Map()
  }
}

// ---------------------------------------------------------------------------
// SonarQube API integration
// ---------------------------------------------------------------------------

export async function fetchSonarQubeIssues(
  projectKey: string,
  apiToken: string,
  branch: string = "main"
): Promise<SonarQubeIssue[]> {
  const issues: SonarQubeIssue[] = []

  try {
    const response = await axios.get(
      `https://sonarcloud.io/api/issues/search`,
      {
        params: {
          projectKey,
          branches: branch,
          statuses: "OPEN",
          ps: "0", // pagination size - large enough for all issues
          sqale: "true",
        },
        headers: {
          Authorization: `Bearer ${apiToken}`,
        },
        timeout: 30000,
      }
    )

    const data = response.data

    if (data.issues) {
      for (const issue of data.issues) {
        issues.push({
          id: issue.id.toString(),
          rule: issue.rule.id,
          severity: issue.severity,
          component: issue.component,
          text: issue.msg || issue.text || "",
          file: issue.path || null,
          line: issue.loc?.begin?.line || null,
          status: issue.status || "OPEN",
          componentUuid: issue.componentUuid || "",
        })
      }
    }

    return issues
  } catch (error) {
    console.error("SonarQube API request failed:", error)
    return []
  }
}

// ---------------------------------------------------------------------------
// Generate consolidated scan report
// ---------------------------------------------------------------------------

export async function generateScanReport(
  repoRoot: string,
  sonarqubeToken: string,
  sonarqubeProject: string
): Promise<ScanResults> {
  // Run npm audit
  const npmFindings = await runNpmAudit(repoRoot)

  // Parse lockfile for version info
  const lockfileVersions = await parseLockfile(repoRoot)

  // Enrich npm findings with installed versions
  const enrichedNpmFindings = npmFindings.map((f) => ({
    ...f,
    installedVersion: lockfileVersions.get(f.packageName) || f.installedVersion,
  }))

  // Fetch SonarQube issues
  const sonarqubeIssues = await fetchSonarQubeIssues(
    sonarqubeProject,
    sonarqubeToken
  )

  // Count severities
  const criticalCount = enrichedNpmFindings.filter(
    (f) => f.severity === "critical").length +
    sonarqubeIssues.filter((i) => i.severity === "critical").length

  const highCount = enrichedNpmFindings.filter(
    (f) => f.severity === "high").length +
    sonarqubeIssues.filter((i) => i.severity === "critical" || i.severity === "major").length

  const mediumCount = enrichedNpmFindings.filter(
    (f) => f.severity === "medium").length

  const lowCount = enrichedNpmFindings.filter(
    (f) => f.severity === "low").length +
    sonarqubeIssues.filter((i) => i.severity === "info" || i.severity === "minor").length

  return {
    npmFindings: enrichedNpmFindings,
    sonarqubeIssues,
    totalFindings: enrichedNpmFindings.length + sonarqubeIssues.length,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
  }
}

export { ScanResults, scanResultsSchema }
