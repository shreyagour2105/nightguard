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
    })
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

  private async apiRequest<T>(endpoint: string, params: Record<string, string> = {}): Promise<T> {
    const url = `${this.baseUrl}/api/${endpoint}`

    const response = await axios.get<T>(url, {
      params,
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
      },
      timeout: 60000,
    })

    return response.data
  }

  async getAnalysisStatus(
    component: string,
    branch: string = "main"
  ): Promise<SonarQubeAnalysisStatus> {
    const data = await this.apiRequest<SonarQubeAnalysisStatus>(
      "qualitygates/project_status",
      { component, branch }
    )

    return {
      status: data.projectStatus.status,
      component: data.component,
      branch,
      coverage: data.projectStatus?.coverage,
      errors: data.projectStatus?.errors || 0,
      warnings: data.projectStatus?.warnings || 0,
      duplications: data.projectStatus?.duplications || 0,
      coverageRaw: data.projectStatus?.coverageRaw,
    }
  }

  async getQualityGateResult(
    component: string,
    branch: string = "main"
  ): Promise<SonarQubeQualityGateResult> {
    const data = await this.apiRequest<SonarQubeQualityGateResult>(
      "qualitygates/project_status",
      { component, branch }
    )

    return {
      status: data.projectStatus.status,
      conditions: data.projectStatus.conditions?.map((c: any) => ({
        metric: c.metric,
        operator: c.operator,
        threshold: c.threshold,
        actual: c.actual,
        status: c.status,
      })) || [],
      conditionsNotMet: data.projectStatus.conditionsNotMet || [],
    }
  }

  async getProjectIssues(
    branch: string = "main",
    status: "OPEN" | "CLOSED" = "OPEN"
  ): Promise<{
    total: number
    issues: Array<{
      id: number
      rule: string
      severity: string
      component: string
      text: string
      file: string | null
      line: number | null
    }>
  }> {
    const data = await this.apiRequest(
      "issues/search",
      {
        component: this.projectKey,
        branches: branch,
        statuses: status,
        ps: "500",
      }
    )

    return {
      total: data.total,
      issues: (data.issues || []).map((issue: any) => ({
        id: issue.id,
        rule: issue.rule.id,
        severity: issue.severity,
        component: issue.component,
        text: issue.msg || issue.text || "",
        file: issue.path || null,
        line: issue.loc?.begin?.line || null,
      })),
    }
  }

  async getProjectMeasurements(
    component: string,
    branch: string = "main"
  ): Promise<{
    coverage: number | null
    bugs: number
    vulnerabilities: number
    codeSmells: number
    reliabilityRating: string
    securityRating: string
    maintainabilityRating: string
  }> {
    const data = await this.apiRequest(
      "measure/component_measures',
      {
        component,
        metricKeys: "coverage,bugs,vulnerabilities,code_smells,reliability_rating,security_rating,maintainability_rating",
      }
    )

    return {
      coverage: data.main?.metrics?.coverage?.value ?? null,
      bugs: (data.main?.metrics?.bugs?.value ?? 0),
      vulnerabilities: (data.main?.metrics?.vulnerabilities?.value ?? 0),
      codeSmells: (data.main?.metrics?.code_smells?.value ?? 0),
      reliabilityRating: data.main?.metrics?.reliability_rating?.value ?? "UNKNOWN",
      securityRating: data.main?.metrics?.security_rating?.value ?? "UNKNOWN",
      maintainabilityRating: data.main?.metrics?.maintainability_rating?.value ?? "UNKNOWN",
    }
  }
}

// ---------------------------------------------------------------------------
// GitHub API client wrapper
// ---------------------------------------------------------------------------

export class GitHubClient {
  private readonly token: string | undefined
  private readonly owner: string
  private readonly repo: string
  private readonly axiosInstance

  constructor(config: {
    owner: string
    repo: string
    apiToken?: string
  }) {
    this.owner = config.owner
    this.repo = config.repo
    this.token = config.apiToken
    this.axiosInstance = axios.create({
      baseURL: "https://api.github.com",
      headers: {
        Authorization: config.apiToken
          ? `token ${config.apiToken}`
          : undefined,
        "Accept": "application/vnd.github.v3+json",
      },
      timeout: 30000,
    })
  }

  async createPullRequest(
    title: string,
    body: string,
    head: string,
    base: string = "main"
  ): Promise<{
    number: number
    url: string
    htmlUrl: string
    commitSha: string
  }> {
    const response = await this.axiosInstance.post(
      `/repos/${this.owner}/${this.repo}/pulls`,
      {
        title,
        body,
        head,
        base,
        maintainer_can_modify: true,
      }
    )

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
    reviews: any[]
    filesChanged: number
    additions: number
    deletions: number
    changedFiles: string[]
  }> {
    const response = await this.axiosInstance.get(
      `/repos/${this.owner}/${this.repo}/pulls/${prNumber}`
    )

    const pr = response.data
    return {
      number: pr.number,
      title: pr.title,
      body: pr.body,
      state: pr.state,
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
      reviews: pr.reviews || [],
      filesChanged: pr.files_changed || 0,
      additions: pr.additions || 0,
      deletions: pr.deletions || 0,
      changedFiles: pr.changed_files || [],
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
    const response = await this.axiosInstance.get(
      `/repos/${this.owner}/${this.repo}/commits/${sha}`
    )

    const commit = response.data
    return {
      sha: commit.sha,
      commit: {
        message: commit.commit.message,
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
    const response = await this.axiosInstance.get(`/repos/${this.owner}/${this.repo}`)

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

  async listBranchProtection( branch: string = "main" ): Promise<{
    requiredStatusCheck: string | null
    enforceAdmins: boolean
    requiredPullRequestReviews: { requiredApprovingReviewCount: number } | null
    requiredLinearity: boolean
    restrictions: any | null
  }> {
    const response = await this.axiosInstance.get(
      `/repos/${this.owner}/${this.repo}/branches/${branch}/protection`
    )

    return response.data
  }

  async checkBranchProtection(
    branch: string = "main"
  ): Promise<{
    hasProtection: boolean
    requiredStatusCheck: string | null
    requiredReviews: number | null
    enforceAdmins: boolean
    requiredLinearity: boolean
  }> {
    const protection = await this.listBranchProtection(branch)

    return {
      hasProtection: !!protection,
      requiredStatusCheck: protection.required_status_checks?.contexts?.[0] || null,
      requiredReviews: protection.required_pull_request_reviews?.required_approving_review_count || null,
      enforceAdmins: protection.enforce_admins || false,
      requiredLinearity: protection.required_linearity || false,
    }
  }
}

// ---------------------------------------------------------------------------
// Evidence chain builder for remediation
// ---------------------------------------------------------------------------

export interface EvidenceLink {
  id: string
  type: "advisory" | "scout-decision" | "remediation-plan" | "tirion-session" | "git-diff" | "verification-result" | "sonarqube-analysis" | "pull-request"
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
    return JSON.stringify({
      runId: this.links[0]?.timestamp || "",
      evidence: this.links,
      generatedAt: new Date().toISOString(),
    }, null, 2)
  }
}

// Export types
export type {
  SonarQubeAnalysisStatus,
  SonarQubeQualityGateResult,
  SonarQubeQualityCondition,
  SonarQubeProjectConfig,
  GitHubRepoConfig,
  EvidenceLink,
}
