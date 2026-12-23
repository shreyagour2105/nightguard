import { spawnSync } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { z } from "zod"

function execute(
  command: string,
  args: string[],
  cwd: string,
  timeout = 30000,
) {
  const result = spawnSync(command, args, {
    cwd,
    timeout,
    killSignal: "SIGKILL",
    encoding: "utf8",
    maxBuffer: 4000000,
    env: {
      PATH: process.env.PATH,
      HOME: cwd,
      GIT_TERMINAL_PROMPT: "0",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      ...(command === "tirion" && process.env.TIRION_API_KEY
        ? { TIRION_API_KEY: process.env.TIRION_API_KEY }
        : {}),
    },
  })
  if (result.status !== 0) throw Error(command + " unavailable or failed")
  return result.stdout
}
const lock = "package-lock.json"
export async function proposeLockUpdate(
  name: string,
  version: string,
  timeout: number,
) {
  if (
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 300000 ||
    !/^(@[a-z0-9._-]+\/)?[a-z0-9][a-z0-9._-]*$/.test(name) ||
    !/^\d+\.\d+\.\d+$/.test(version)
  )
    throw Error("Invalid target")
  const cwd = await mkdtemp(join(tmpdir(), "nightguard-"))
  const git = (...args: string[]) =>
    execute("git", ["-c", "core.hooksPath=/dev/null", ...args], cwd)
  try {
    git("clone", "--no-local", "--quiet", "--", process.cwd(), ".")
    const base = git("rev-parse", "HEAD").trim()
    execute(
      "tirion",
      [
        "--headless",
        "--worktree",
        cwd,
        "--prompt",
        `Update only ${lock} for ${name} to ${version}. Do not commit or run scripts.`,
        "--timeout",
        String(timeout),
        "--allow-files",
        lock,
        "--budget",
        "4000",
        "--retry",
        "0",
      ],
      cwd,
      timeout,
    )
    if (
      git("rev-parse", "HEAD").trim() !== base ||
      git("status", "--porcelain", "--untracked-files=all").trim() !==
        "M " + lock
    )
      throw Error("Unexpected patch scope")
    const diff = git("diff", "--no-ext-diff", "--no-textconv", base, "--", lock)
    if (
      !diff.includes("@@") ||
      /^(old mode|new mode|deleted file|new file)/m.test(diff)
    )
      throw Error("Invalid patch")
    git("add", "--", lock)
    git(
      "-c",
      "user.name=NightGuard",
      "-c",
      "user.email=nightguard@localhost",
      "commit",
      "-m",
      "Propose lockfile update",
    )
    return { diff, commitSha: git("rev-parse", "HEAD").trim(), base }
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
}

export async function verifyPatch(commitSha: string, diff: string) {
  const repository = process.env.GITHUB_REPOSITORY
  if (
    !repository ||
    !/^[-\w.]+\/[-\w.]+$/.test(repository) ||
    !z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .safeParse(commitSha).success
  )
    return { valid: false, issues: ["Missing trusted repository or SHA"] }
  const get = async (path: string, accept = "application/vnd.github+json") => {
    const response = await fetch(
      "https://api.github.com/repos/" + repository + path,
      {
        redirect: "error",
        signal: AbortSignal.timeout(15000),
        headers: {
          Accept: accept,
          ...(process.env.GITHUB_TOKEN
            ? { Authorization: "Bearer " + process.env.GITHUB_TOKEN }
            : {}),
        },
      },
    )
    if (!response.ok) throw Error("GitHub evidence unavailable")
    return response
  }
  const path = "/commits/" + commitSha
  const actual = await (await get(path, "application/vnd.github.diff")).text()
  const files = actual
    .split("\n")
    .filter((line) => line.startsWith("diff --git "))
  if (
    !actual ||
    actual !== diff ||
    files.length !== 1 ||
    files[0] !== "diff --git a/package-lock.json b/package-lock.json" ||
    /^(old mode|new mode|deleted file|new file)/m.test(actual)
  )
    return { valid: false, issues: ["Unexpected patch scope or content"] }
  const response = await get(
    "/actions/workflows/ci.yml/runs?head_sha=" +
      commitSha +
      "&event=pull_request",
  )
  const run = z
    .object({
      workflow_runs: z.array(
        z.object({
          head_sha: z.string(),
          conclusion: z.string().nullable(),
          id: z.number(),
        }),
      ),
    })
    .parse(await response.json()).workflow_runs[0]
  if (run?.head_sha !== commitSha || run.conclusion !== "success")
    return { valid: false, issues: ["Missing successful PR workflow"] }
  const jobs = z
    .object({
      jobs: z.array(
        z.object({
          name: z.string(),
          conclusion: z.string().nullable(),
          steps: z.array(
            z.object({ name: z.string(), conclusion: z.string().nullable() }),
          ),
        }),
      ),
    })
    .parse(await (await get("/actions/runs/" + run.id + "/jobs")).json()).jobs
  const job = jobs.find(
    (j) => j.name === "build-and-test" && j.conclusion === "success",
  )
  const issues = [
    "Install",
    "Audit",
    "Lint",
    "Typecheck",
    "Test",
    "Build",
    "Secret scan",
    "Sonar quality gate",
  ].filter(
    (name) =>
      !job?.steps.some((s) => s.name === name && s.conclusion === "success"),
  )
  return { valid: !issues.length, issues }
}
