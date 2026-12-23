import { fetchSonarQubeIssues } from "@nightguard/security"
try {
  const issues = await fetchSonarQubeIssues(
    process.env.SONAR_PROJECT_KEY,
    process.env.SONAR_TOKEN,
    process.env.SONAR_BRANCH,
  )
  const counts = {}
  for (const issue of issues)
    counts[issue.severity] = (counts[issue.severity] ?? 0) + 1
  process.stdout.write(JSON.stringify({ total: issues.length, counts }))
} catch {
  process.exitCode = 1
}
