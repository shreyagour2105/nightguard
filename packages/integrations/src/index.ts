// packages/integrations/src/index.ts
// SonarQube Cloud API integration, GitHub API wrappers, and third-party service connectors

import { z } from "zod"
import axios from "axios"

// ---------------------------------------------------------------------------
// SonarQube Cloud API types and client
// ---------------------------------------------------------------------------

export interface SonarQubeAnalysisStatus {
  status: "PENDING" | "SUCCESS" | "FAILURE"
  component: string
  branch: string
  coverage: number | null
  errors: number
  warnings: number
  duplications: number
  coverageRaw: string | null
}

export const sonarqubeAnalysisStatusSchema = z.object({
  status: z.enum(["PENDING", "SUCCESS", "FAILURE"]),
  component: z.string(),
  branch: z.string(),
  coverage: z.number().nullable(),
  errors: z.number(),
  warnings: z.number(),
  duplications: z.number(),
  coverageRaw: z.string().nullable(),
})

export interface SonarQubeQualityGateResult {
  status: "PASS" | "FAIL" | "ERROR"
  conditions: SonarQubeQualityCondition[]
  conditionsNotMet: string[]
}

export interface SonarQubeQualityCondition {
  metric: string
  operator: "=" | "!=" | ">" | ">=" | "<" | "<="
  threshold: number
  actual: number
  status: "OK" | "WARN" | "ERROR"
}

export const sonarqubeQualityGateSchema = z.object({
  status: z.enum(["PASS", "FAIL", "ERROR"]),
  conditions: z.array(
    z.object({
      metric: z.string(),
      operator: z.enum(["=", "!=", ">", ">=", "<", "<="]),
      threshold: z.number(),
      actual: z.number(),
      status: z.enum(["OK", "WARN", "ERROR"]),
    }),
  ),
  conditionsNotMet: z.array(z.string()),
})

export interface SonarQubeProjectConfig {
  projectKey: string
  projectName: string
  organization: string
  defaultBranch: string
  sonarqubeUrl: string
}

export interface GitHubRepoConfig {
  owner: string
  repo: string
  githubUrl: string
  apiUrl: string
  apiToken?: string
}

// ---------------------------------------------------------------------------
// SonarQube Cloud client
// ---------------------------------------------------------------------------

export class SonarQubeClient {
  private readonly apiToken: string
  private readonly baseUrl: string
  private readonly projectKey: string

  constructor(config: {
    apiToken: string
    baseUrl?: string
    projectKey: string
  }) {
    this.apiToken = config.apiToken
    this.baseUrl = config.baseUrl || "https://sonarcloud.io"
    this.projectKey = config.projectKey
  }

  private async apiRequest<T>(
    endpoint: string,
    params: Record<string, string> = {},
  ): Promise<T> {
    const url = `${this.baseUrl}/api/${endpoint}`

    const response = await axios
      .get<T>(url, {
        params,
        headers: {
          Authorization: `Bearer ${this.apiToken}`,
        },
        timeout: 60000,
        maxRedirects: 0,
      })
      .catch(() => {
        throw Error("Service request failed")
      })

    return response.data
  }

  async getAnalysisStatus(
    component: string,
    branch: string = "main",
  ): Promise<SonarQubeAnalysisStatus> {
    const gate = await this.getQualityGateResult(component, branch)
    const metrics = await this.getProjectMeasurements(component, branch)
    return {
      component,
      branch,
      status: gate.status === "PASS" ? "SUCCESS" : "FAILURE",
      coverage: metrics.coverage,
      coverageRaw: metrics.coverage?.toString() ?? null,
      errors: gate.conditionsNotMet.length,
      warnings: gate.conditions.filter((c) => c.status === "WARN").length,
      duplications: metrics.duplications,
    }
  }
  async getQualityGateResult(
    component = this.projectKey,
    branch = "main",
  ): Promise<SonarQubeQualityGateResult> {
    const raw = await this.apiRequest("qualitygates/project_status", {
      projectKey: component,
      branch,
    })
    const { projectStatus } = z
      .object({
        projectStatus: z.object({
          status: z.string(),
          conditions: z
            .array(
              z.object({
                metricKey: z.string(),
                comparator: z.enum(["GT", "LT", "EQ", "NE"]),
                errorThreshold: z.coerce.number(),
                actualValue: z.coerce.number(),
                status: z.enum(["OK", "WARN", "ERROR"]),
              }),
            )
            .default([]),
        }),
      })
      .parse(raw)
    const operators = { GT: ">", LT: "<", EQ: "=", NE: "!=" } as const
    const conditions = projectStatus.conditions.map((c) => ({
      metric: c.metricKey,
      operator: operators[c.comparator],
      threshold: c.errorThreshold,
      actual: c.actualValue,
      status: c.status,
    }))
    const conditionsNotMet = conditions
      .filter((c) => c.status !== "OK")
      .map((c) => c.metric)
    return {
      status:
        projectStatus.status === "OK" && !conditionsNotMet.length
          ? "PASS"
          : projectStatus.status === "ERROR"
            ? "FAIL"
            : "ERROR",
      conditions,
      conditionsNotMet,
    }
  }
  async getProjectIssues(branch = "main", status: "OPEN" | "CLOSED" = "OPEN") {
    const raw = await this.apiRequest("issues/search", {
      componentKeys: this.projectKey,
      branch,
      statuses: status,
      ps: "500",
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
      .parse(raw)
    return {
      total: data.paging.total,
      issues: data.issues.map((i) => ({
        id: i.key,
        rule: i.rule,
        severity: i.severity,
        component: i.component,
        text: i.message,
        file: i.component.split(":")[1] ?? null,
        line: i.line ?? null,
      })),
    }
  }
  async getProjectMeasurements(component = this.projectKey, branch = "main") {
    const raw = await this.apiRequest("measures/component", {
      component,
      branch,
      metricKeys:
        "coverage,bugs,vulnerabilities,code_smells,reliability_rating,security_rating,sqale_rating,duplicated_blocks",
    })
    const { measures } = z
      .object({
        component: z.object({
          measures: z.array(
            z.object({ metric: z.string(), value: z.string() }),
          ),
        }),
      })
      .parse(raw).component
    const m = new Map(measures.map((i) => [i.metric, i.value]))
    return {
      coverage: m.has("coverage") ? Number(m.get("coverage")) : null,
      bugs: Number(m.get("bugs")),
      vulnerabilities: Number(m.get("vulnerabilities")),
      codeSmells: Number(m.get("code_smells")),
      duplications: Number(m.get("duplicated_blocks")),
      reliabilityRating: m.get("reliability_rating") ?? "UNKNOWN",
      securityRating: m.get("security_rating") ?? "UNKNOWN",
      maintainabilityRating: m.get("sqale_rating") ?? "UNKNOWN",
    }
  }
}

export class GitHubClient {
  private readonly owner: string
  private readonly repo: string
  private readonly axiosInstance

  constructor(config: { owner: string; repo: string; apiToken?: string }) {
    this.owner = config.owner
    this.repo = config.repo
    if (
      ![config.owner, config.repo].every(
        (x) => /^[\w.-]+$/.test(x) && !x.startsWith("."),
      )
    )
      throw Error("Invalid repository")
    this.axiosInstance = axios.create({
      baseURL: "https://api.github.com",
      headers: {
        ...(config.apiToken
          ? { Authorization: `Bearer ${config.apiToken}` }
          : {}),
        Accept: "application/vnd.github.v3+json",
      },
      timeout: 30000,
      maxRedirects: 0,
    })
    this.axiosInstance.interceptors.response.use(
      (r) => r,
      () => Promise.reject(Error("GitHub request failed")),
    )
  }

  async createPullRequest(
    title: string,
    body: string,
    head: string,
    base: string = "main",
  ): Promise<{
    number: number
    url: string
    htmlUrl: string
    commitSha: string
  }> {
    const response = await this.axiosInstance.post<{
      number: number
      url: string
      html_url: string
      head: { sha: string }
    }>(`/repos/${this.owner}/${this.repo}/pulls`, {
      title,
      body,
      head,
      base,
      maintainer_can_modify: true,
    })

    const pr = response.data
    return {
      number: pr.number,
      url: pr.url,
      htmlUrl: pr.html_url,
      commitSha: pr.head.sha,
    }
  }

  async getPullRequest(prNumber: number): Promise<{
    number: number
    title: string
    body: string
    state: "OPEN" | "CLOSED"
    merged: boolean
    head: { ref: string; sha: string }
    base: { ref: string }
    user: { login: string }
    reviews: unknown[]
    filesChanged: number
    additions: number
    deletions: number
    changedFiles: string[]
  }> {
    const response = await this.axiosInstance.get<{
      number: number
      title: string
      body: string | null
      state: "open" | "closed"
      merged: boolean
      head: { ref: string; sha: string }
      base: { ref: string }
      user: { login: string }
      changed_files: number
      additions: number
      deletions: number
    }>(`/repos/${this.owner}/${this.repo}/pulls/${prNumber}`)

    const pr = response.data
    return {
      number: pr.number,
      title: pr.title,
      body: pr.body ?? "",
      state: pr.state === "open" ? "OPEN" : "CLOSED",
      merged: pr.merged || false,
      head: {
        ref: pr.head.ref,
        sha: pr.head.sha,
      },
      base: {
        ref: pr.base.ref,
      },
      user: {
        login: pr.user.login,
      },
      reviews: (
        await this.axiosInstance.get<unknown[]>(
          `/repos/${this.owner}/${this.repo}/pulls/${prNumber}/reviews`,
        )
      ).data,
      filesChanged: pr.changed_files || 0,
      additions: pr.additions || 0,
      deletions: pr.deletions || 0,
      changedFiles: (
        await this.axiosInstance.get<{ filename: string }[]>(
          `/repos/${this.owner}/${this.repo}/pulls/${prNumber}/files`,
        )
      ).data.map((f) => f.filename),
    }
  }

  async getCommit(sha: string): Promise<{
    sha: string
    commit: {
      message: string
      author: { name: string; date: string }
      tree: { sha: string }
    }
    author: { login: string | null }
    committer: { login: string | null }
  }> {
    const response = await this.axiosInstance.get<{
      sha: string
      commit: {
        message: string
        author: { name: string; date: string }
        tree: { sha: string }
      }
      author: { login: string } | null
      committer: { login: string } | null
    }>(`/repos/${this.owner}/${this.repo}/commits/${sha}`)

    const commit = response.data
    return {
      sha: commit.sha,
      commit: {
        message: commit.commit.message,
        tree: commit.commit.tree,
        author: {
          name: commit.commit.author?.name || "",
          date: commit.commit.author?.date || "",
        },
      },
      author: {
        login: commit.author?.login || null,
      },
      committer: {
        login: commit.committer?.login || null,
      },
    }
  }

  async getRepositoryInfo(): Promise<{
    name: string
    fullName: string
    description: string
    defaultBranch: string
    homepage: string
    topics: string[]
    license: { spdxId: string } | null
  }> {
    const response = await this.axiosInstance.get<{
      name: string
      full_name: string
      description: string | null
      default_branch: string
      homepage: string | null
      topics: string[]
      license: { spdx_id: string } | null
    }>(`/repos/${this.owner}/${this.repo}`)

    const repo = response.data
    return {
      name: repo.name,
      fullName: repo.full_name,
      description: repo.description || "",
      defaultBranch: repo.default_branch,
      homepage: repo.homepage || "",
      topics: repo.topics || [],
      license: repo.license ? { spdxId: repo.license.spdx_id } : null,
    }
  }

  async listBranchProtection(branch: string = "main"): Promise<{
    requiredStatusCheck: string | null
    enforceAdmins: boolean
    requiredPullRequestReviews: { requiredApprovingReviewCount: number } | null
    requiredLinearity: boolean
    restrictions: unknown
  }> {
    const response = await this.axiosInstance.get<{
      required_status_checks?: { contexts: string[] }
      enforce_admins?: { enabled: boolean }
      required_pull_request_reviews?: {
        required_approving_review_count: number
      }
      required_linear_history?: { enabled: boolean }
      restrictions: unknown
    }>(
      `/repos/${this.owner}/${this.repo}/branches/${encodeURIComponent(branch)}/protection`,
    )

    const p = response.data
    return {
      requiredStatusCheck: p.required_status_checks?.contexts[0] ?? null,
      enforceAdmins: p.enforce_admins?.enabled ?? false,
      requiredPullRequestReviews: p.required_pull_request_reviews
        ? {
            requiredApprovingReviewCount:
              p.required_pull_request_reviews.required_approving_review_count,
          }
        : null,
      requiredLinearity: p.required_linear_history?.enabled ?? false,
      restrictions: p.restrictions,
    }
  }

  async checkBranchProtection(branch: string = "main"): Promise<{
    hasProtection: boolean
    requiredStatusCheck: string | null
    requiredReviews: number | null
    enforceAdmins: boolean
    requiredLinearity: boolean
  }> {
    const protection = await this.listBranchProtection(branch)

    return {
      hasProtection: !!protection,
      requiredStatusCheck: protection.requiredStatusCheck,
      requiredReviews:
        protection.requiredPullRequestReviews?.requiredApprovingReviewCount ??
        null,
      enforceAdmins: protection.enforceAdmins || false,
      requiredLinearity: protection.requiredLinearity || false,
    }
  }
}

// ---------------------------------------------------------------------------
// Evidence chain builder for remediation
// ---------------------------------------------------------------------------

export interface EvidenceLink {
  id: string
  type:
    | "advisory"
    | "scout-decision"
    | "remediation-plan"
    | "tirion-session"
    | "git-diff"
    | "verification-result"
    | "sonarqube-analysis"
    | "pull-request"
  reference: string
  timestamp: string
  description: string
}

export class EvidenceChain {
  private links: EvidenceLink[] = []

  addLink(link: EvidenceLink): void {
    this.links.push(link)
  }

  getLinksByType(type: EvidenceLink["type"]): EvidenceLink[] {
    return this.links.filter((l) => l.type === type)
  }

  toJson(): string {
    return JSON.stringify(
      {
        runId: this.links[0]?.timestamp || "",
        evidence: this.links,
        generatedAt: new Date().toISOString(),
      },
      null,
      2,
    )
  }
}
