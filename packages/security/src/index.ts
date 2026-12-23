// packages/security/src/index.ts
// Security scanning and vulnerability assessment tools for npm dependencies

import { z } from "zod"
import { spawnSync } from "child_process"
import { readFile } from "fs/promises"
import { dirname, join } from "node:path"
import axios from "axios"

// ---------------------------------------------------------------------------
// npm audit parsing and vulnerability report types
// ---------------------------------------------------------------------------

export interface NpmAuditFinding {
  id: string
  advisoryId: string
  severity: "critical" | "high" | "medium" | "low" | "info"
  packageName: string
  installedVersion: string
  fixedVersion: string | null
  title: string
  description: string
  url: string
  cve: string | null
  ecosystem: "npm"
}

export const npmAuditFindingSchema = z.object({
  id: z.string(),
  advisoryId: z.string(),
  severity: z.enum(["critical", "high", "medium", "low", "info"]),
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
  sonarqubeIssues: z.array(
    z.object({
      id: z.string(),
      rule: z.string(),
      severity: z.enum(["blocker", "critical", "major", "minor", "info"]),
      component: z.string(),
      text: z.string(),
      file: z.string().nullable(),
      line: z.number().nullable(),
      status: z.enum(["OPEN", "CLOSED"]),
      componentUuid: z.string(),
    }),
  ),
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
  options: {
    lockfile?: "package-lock.json" | "yarn.lock" | "pnpm-lockfile"
  } = {},
): Promise<NpmAuditFinding[]> {
  if (options.lockfile && options.lockfile !== "package-lock.json")
    throw Error("npm requires package-lock.json")
  const result = spawnSync(
    process.execPath,
    [join(dirname(process.execPath), "npm"), "audit", "--json"],
    {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 120000,
      killSignal: "SIGKILL",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ...Object.fromEntries(
          Object.entries(process.env).filter(([name]) =>
            /^(https?_proxy|no_proxy|node_extra_ca_certs|ssl_cert_file|npm_config_cache)$/i.test(
              name,
            ),
          ),
        ),
      },
      maxBuffer: 16000000,
    },
  )
  if (result.error || (result.status !== 0 && result.status !== 1))
    throw Error("Audit failed")
  const versions = await parseLockfile(repoRoot)
  return parseAudit(JSON.parse(result.stdout), versions)
}

export function parseAudit(
  input: unknown,
  versions = new Map<string, string>(),
): NpmAuditFinding[] {
  const advisory = z.object({
    source: z.number(),
    title: z.string(),
    url: z.string().url(),
  })
  const report = z
    .object({
      vulnerabilities: z.record(
        z.string(),
        z.object({
          severity: z.enum(["info", "low", "moderate", "high", "critical"]),
          via: z.array(z.union([z.string(), advisory])),
          fixAvailable: z.union([
            z.boolean(),
            z.object({ name: z.string(), version: z.string() }),
          ]),
        }),
      ),
    })
    .parse(input)
  return Object.entries(report.vulnerabilities).flatMap(([name, v]) =>
    v.via.map((a) => {
      const advisoryId = typeof a === "string" ? a : String(a.source)
      return npmAuditFindingSchema.parse({
        id: name + "-" + advisoryId,
        advisoryId,
        ecosystem: "npm",
        packageName: name,
        installedVersion: versions.get(name) ?? "unknown",
        fixedVersion:
          typeof v.fixAvailable === "object" && v.fixAvailable.name === name
            ? v.fixAvailable.version
            : null,
        severity: v.severity === "moderate" ? "medium" : v.severity,
        title: typeof a === "string" ? "Depends on " + a : a.title,
        description: "",
        url:
          typeof a === "string"
            ? "https://www.npmjs.com/package/" + encodeURIComponent(a)
            : a.url,
        cve: null,
      })
    }),
  )
}

export async function parseLockfile(
  repoRoot: string,
  lockfile:
    | "package-lock.json"
    | "yarn.lock"
    | "pnpm-lockfile" = "package-lock.json",
): Promise<Map<string, string>> {
  const lockfilePath = join(repoRoot, lockfile)

  try {
    const content = await readFile(lockfilePath, "utf-8")
    const lockfileData = z
      .object({
        packages: z.unknown().optional(),
        dependencies: z.unknown().optional(),
      })
      .parse(JSON.parse(content))
    const versions = new Map<string, string>()

    const entries = z
      .record(z.string(), z.object({ version: z.string().optional() }))
      .parse(lockfileData.packages ?? lockfileData.dependencies)
    for (const [path, dep] of Object.entries(entries)) {
      if (dep.version)
        versions.set(path.replace(/^node_modules\//, ""), dep.version)
    }
    return versions
  } catch {
    throw Error("Invalid or missing lockfile")
  }
}

// ---------------------------------------------------------------------------
// SonarQube API integration
// ---------------------------------------------------------------------------

export async function fetchSonarQubeIssues(
  projectKey: string,
  apiToken: string,
  branch: string = "main",
): Promise<SonarQubeIssue[]> {
  const issues: SonarQubeIssue[] = []

  if (!projectKey && !apiToken) return []
  if (!projectKey || !apiToken) throw Error("Incomplete Sonar configuration")
  for (let page = 1; page <= 20; page++) {
    const response = await axios
      .get<unknown>("https://sonarcloud.io/api/issues/search", {
        params: {
          componentKeys: projectKey,
          branch,
          resolved: false,
          ps: 500,
          p: page,
        },
        headers: { Authorization: "Bearer " + apiToken },
        timeout: 30000,
        maxRedirects: 0,
      })
      .catch(() => {
        throw Error("Sonar issues unavailable")
      })
    const data = z
      .object({
        paging: z.object({ total: z.number() }),
        issues: z.array(
          z.object({
            key: z.string(),
            rule: z.string(),
            severity: z.string(),
            component: z.string(),
            message: z.string(),
            line: z.number().optional(),
          }),
        ),
      })
      .parse(response.data)
    for (const issue of data.issues)
      issues.push({
        id: issue.key,
        rule: issue.rule,
        severity: z
          .enum(["blocker", "critical", "major", "minor", "info"])
          .parse(issue.severity.toLowerCase()),
        component: issue.component,
        text: issue.message,
        file: issue.component.split(":").slice(1).join(":") || null,
        line: issue.line ?? null,
        status: "OPEN",
        componentUuid: "",
      })
    if (issues.length >= data.paging.total) return issues
  }
  throw Error("Incomplete Sonar pagination")
}

export async function generateScanReport(
  repoRoot: string,
  sonarqubeToken: string,
  sonarqubeProject: string,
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
    sonarqubeToken,
  )

  // Count severities
  const criticalCount =
    enrichedNpmFindings.filter((f) => f.severity === "critical").length +
    sonarqubeIssues.filter(
      (i) => i.severity === "critical" || i.severity === "blocker",
    ).length

  const highCount =
    enrichedNpmFindings.filter((f) => f.severity === "high").length +
    sonarqubeIssues.filter((i) => i.severity === "major").length

  const mediumCount = enrichedNpmFindings.filter(
    (f) => f.severity === "medium",
  ).length

  const lowCount =
    enrichedNpmFindings.filter(
      (f) => f.severity === "low" || f.severity === "info",
    ).length +
    sonarqubeIssues.filter(
      (i) => i.severity === "info" || i.severity === "minor",
    ).length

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
