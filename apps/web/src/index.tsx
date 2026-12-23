// apps/web/src/index.tsx
// NightGuard web frontend - premium security operations dashboard

import { useState, useEffect, useCallback } from "react"
import {
  Container,
  Row,
  Col,
  Card,
  Badge,
  Button,
  Table,
  Alert,
} from "react-bootstrap"
import type { ScanResults } from "@nightguard/security"
import { io } from "socket.io-client"
import "bootstrap/dist/css/bootstrap.min.css"
import "bootstrap/dist/css/bootstrap-reboot.min.css"

// ---------------------------------------------------------------------------
// Types for the dashboard
// ---------------------------------------------------------------------------

type ShiftStatus =
  | "QUEUED"
  | "DISCOVERING"
  | "TRIAGING"
  | "PLANNED"
  | "WORKTREE_READY"
  | "TIRION_RUNNING"
  | "PATCH_GENERATED"
  | "VERIFYING"
  | "SONAR_PENDING"
  | "VERIFIED"
  | "PR_CREATED"
  | "REPORTED"
  | "RETRY_PENDING"
  | "WAITING_FOR_REVIEW"
  | "BLOCKED"
  | "FAILED"
  | "REJECTED"
  | "CANCELLED"
  | "RECOVERING"

type ShiftPhase = "scout" | "remediator" | "gatekeeper" | "report"

type ShiftMetadata = {
  runId: string
  taskId: string
  attemptId: string
  workflow: ShiftStatus
  currentPhase: ShiftPhase
  status: "running" | "paused" | "completed" | "failed" | "cancelled"
  createdAt: string
  updatedAt: string
  repositoriesChecked: number
  findingsDiscovered: number
  uniqueRemediations: number
  failedAttempts: number
  recoveryEvents: number
}

type EvidenceLink = {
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

// ---------------------------------------------------------------------------
// Color mapping for states
// ---------------------------------------------------------------------------

const stateColors: Record<ShiftStatus, { bg: string; text: string }> = {
  QUEUED: { bg: "#6B7280", text: "white" },
  DISCOVERING: { bg: "#F59E0B", text: "white" },
  TRIAGING: { bg: "#F59E0B", text: "white" },
  PLANNED: { bg: "#10B981", text: "white" },
  WORKTREE_READY: { bg: "#10B981", text: "white" },
  TIRION_RUNNING: { bg: "#3B82F6", text: "white" },
  PATCH_GENERATED: { bg: "#8B5CF6", text: "white" },
  VERIFYING: { bg: "#EF4444", text: "white" },
  SONAR_PENDING: { bg: "#F97316", text: "white" },
  VERIFIED: { bg: "#10B981", text: "white" },
  PR_CREATED: { bg: "#84CC16", text: "white" },
  REPORTED: { bg: "#059669", text: "white" },
  RETRY_PENDING: { bg: "#6B7280", text: "white" },
  WAITING_FOR_REVIEW: { bg: "#84CC16", text: "white" },
  BLOCKED: { bg: "#EF4444", text: "white" },
  FAILED: { bg: "#78716C", text: "white" },
  REJECTED: { bg: "#EF4444", text: "white" },
  CANCELLED: { bg: "#6B7280", text: "white" },
  RECOVERING: { bg: "#F59E0B", text: "white" },
}

// State step ordering for progress bar
const stateOrder: ShiftStatus[] = [
  "QUEUED",
  "DISCOVERING",
  "TRIAGING",
  "PLANNED",
  "WORKTREE_READY",
  "TIRION_RUNNING",
  "PATCH_GENERATED",
  "VERIFYING",
  "SONAR_PENDING",
  "VERIFIED",
  "PR_CREATED",
  "REPORTED",
]

// ---------------------------------------------------------------------------
// Helper functions
// ---------------------------------------------------------------------------

function getStateInfo(state: ShiftStatus) {
  return {
    color: stateColors[state] || { bg: "#6B7280", text: "white" },
    isCompleted:
      state === "REPORTED" ||
      state === "FAILED" ||
      state === "REJECTED" ||
      state === "CANCELLED",
    isRunning:
      !stateColors[state].bg.includes("500") || state === "TIRION_RUNNING",
  }
}

// ---------------------------------------------------------------------------
// NightGuard Dashboard Component
// ---------------------------------------------------------------------------

interface NightGuardDashboardProps {
  initialRunId?: string
}

export function NightGuardDashboard({
  initialRunId,
}: NightGuardDashboardProps = {}) {
  const [runId, setRunId] = useState(initialRunId || "")
  const [shiftState, setShiftState] = useState<ShiftStatus>("QUEUED")
  const [phase, setPhase] = useState<ShiftPhase>("scout")
  const [metadata, setMetadata] = useState<ShiftMetadata>({
    runId: "",
    taskId: "",
    attemptId: "",
    workflow: "QUEUED",
    currentPhase: "scout",
    status: "running",
    createdAt: "",
    updatedAt: "",
    repositoriesChecked: 0,
    findingsDiscovered: 0,
    uniqueRemediations: 0,
    failedAttempts: 0,
    recoveryEvents: 0,
  })
  const [scanResults, setScanResults] = useState<ScanResults | null>(null)
  const findings = scanResults?.npmFindings ?? []
  const [evidenceLinks, setEvidenceLinks] = useState<EvidenceLink[]>([])
  const [statusMessage, setStatusMessage] = useState("")
  type Snapshot = {
    metadata: ShiftMetadata
    evidenceChain: string
    scanResults?: ScanResults
  }
  const update = useCallback((data: Snapshot) => {
    setMetadata(data.metadata)
    setRunId(data.metadata.runId)
    setShiftState(data.metadata.workflow)
    setPhase(data.metadata.currentPhase)
    const chain = JSON.parse(data.evidenceChain) as { evidence: EvidenceLink[] }
    setEvidenceLinks(chain.evidence)
    if (data.scanResults) setScanResults(data.scanResults)
  }, [])
  useEffect(() => {
    if (!runId) return
    const socket = io({ transports: ["websocket"] })
    const controller = new AbortController()
    socket.on("state-updated", (data: Snapshot) => {
      if (data.metadata.runId === runId) update(data)
    })
    async function load() {
      const [shift, scan] = await Promise.all(
        ["shift", "scan"].map((path) =>
          fetch("/api/" + path + "/" + encodeURIComponent(runId), {
            signal: controller.signal,
          }),
        ),
      )
      if (!shift?.ok || !scan?.ok) throw Error()
      const data = (await shift.json()) as Snapshot
      const result = (await scan.json()) as { scanResults: ScanResults }
      if (!controller.signal.aborted) update({ ...data, ...result })
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setStatusMessage("Unable to load scan")
    })
    return () => {
      controller.abort()
      socket.disconnect()
    }
  }, [runId, update])
  async function action(path: string) {
    setStatusMessage("Working…")
    try {
      const response = await fetch("/api/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(runId ? { runId } : {}),
      })
      if (!response.ok) throw Error()
      update((await response.json()) as Snapshot)
      setStatusMessage("")
    } catch {
      setStatusMessage(
        "Request failed. Check the local API and scan configuration.",
      )
    }
  }
  const handleEmergencyStop = () => {
    void action("emergency-stop")
  }

  // Format runtime
  const formatRuntime = useCallback((start: string): string => {
    if (!start) return "—"
    const startTime = new Date(start).getTime()
    const endTime = new Date().getTime()
    const diffMs = endTime - startTime
    const hours = Math.floor(diffMs / 3600000)
    const minutes = Math.floor((diffMs % 3600000) / 60000)
    const seconds = Math.floor((diffMs % 60000) / 1000)
    return `${hours}h ${minutes}m ${seconds}s`
  }, [])

  // Get state badge class
  const getStateBadgeClass = useCallback((state: ShiftStatus) => {
    const bg = stateColors[state]?.bg || "#6B7280"
    // Map bg color to bootstrap class
    const bgMap: Record<string, string> = {
      "#6B7280": "secondary",
      "#F59E0B": "warning",
      "#10B981": "success",
      "#3B82F6": "primary",
      "#8B5CF6": "purple",
      "#EF4444": "danger",
      "#F97316": "orange",
      "#059669": "primary",
      "#78716C": "dark",
      "#84CC16": "lime",
    }
    return bgMap[bg] || "secondary"
  }, [])

  // Progress bar percentage
  const getProgressPercentage = useCallback((state: ShiftStatus) => {
    const currentIndex = stateOrder.indexOf(state)
    if (currentIndex === -1) return 0
    return Math.round((currentIndex / (stateOrder.length - 1)) * 100)
  }, [])

  // Render state progress item
  const renderProgressItem = useCallback(
    (state: ShiftStatus) => {
      const percentage = getProgressPercentage(state)
      return (
        <tr key={state} className="align-items-center">
          <td>
            <Badge
              bg="light"
              className={`bg-${getStateBadgeClass(state)} text-white`}
              style={{ width: "auto", padding: "0 8px" }}
            >
              {state}
            </Badge>
          </td>
          <td>
            <div className="progress" style={{ height: 8 }}>
              <div
                className={`progress-bar bg-${getStateBadgeClass(state)}`}
                role="progressbar"
                style={{ width: `${percentage}%` }}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                &nbsp;{percentage}%
              </div>
            </div>
          </td>
        </tr>
      )
    },
    [shiftState, getProgressPercentage, getStateBadgeClass],
  )

  // Render findings table
  const renderFindingsTable = useCallback(() => {
    if (!findings || findings.length === 0) {
      return <p>No npm findings</p>
    }

    return (
      <Table bordered>
        <thead>
          <tr>
            <td>Severity</td>
            <td>Package</td>
            <td>Installed</td>
            <td>Fixed</td>
            <td>Advisory</td>
            <td>Source</td>
            <td>Action</td>
          </tr>
        </thead>
        <tbody>
          {findings.map((f, idx) => (
            <tr key={idx}>
              <td>
                <Badge
                  bg={
                    f.severity === "critical"
                      ? "danger"
                      : f.severity === "high"
                        ? "warning"
                        : "secondary"
                  }
                  style={{ fontSize: "0.7rem" }}
                >
                  {f.severity}
                </Badge>
              </td>
              <td>{f.packageName}</td>
              <td>{f.installedVersion}</td>
              <td>{f.fixedVersion || "N/A"}</td>
              <td>{f.title}</td>
              <td>npm audit</td>
              <td>
                <Button
                  size="sm"
                  variant="link"
                  style={{ fontSize: "0.7rem" }}
                  onClick={() => console.log("View details", f)}
                >
                  View
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    )
  }, [findings])

  // Render evidence chain
  const renderEvidenceChain = useCallback(() => {
    if (!evidenceLinks || evidenceLinks.length === 0) {
      return (
        <Card>
          <Card.Body>
            <Card.Text>No evidence links yet</Card.Text>
          </Card.Body>
        </Card>
      )
    }

    return (
      <Card>
        <Card.Header>Evidence Chain</Card.Header>
        <Card.Body>
          {evidenceLinks.map((link: EvidenceLink, idx: number) => (
            <div key={idx}>
              <Card.Title>{link.description}</Card.Title>
              <Card.Text>
                <small>
                  <strong>Type:</strong> {link.type}
                  &nbsp;&bull;&nbsp;
                  <strong>Timestamp:</strong> {link.timestamp}
                </small>
              </Card.Text>
            </div>
          ))}
        </Card.Body>
      </Card>
    )
  }, [evidenceLinks])

  function renderActionButtons() {
    if (!runId)
      return (
        <Button onClick={() => void action("shift/start")}>
          Start local scan
        </Button>
      )
    if (getStateInfo(shiftState).isCompleted) return null
    return (
      <>
        <Button onClick={() => void action("scout/run")}>Run Scout</Button>{" "}
        <Button onClick={() => void action("report/generate")}>
          Generate morning report
        </Button>
      </>
    )
  }

  // Main render
  return (
    <Container fluid>
      <h2>NightGuard — Autonomous Security Maintenance</h2>

      <hr />

      {/* Shift Status Overview */}
      <Row>
        <Col md={4}>
          <Card>
            <Card.Body>
              <h5 className="card-title">Shift Status</h5>
              <Badge
                bg="light"
                className={`bg-${getStateBadgeClass(shiftState).replace("bg-", "")} text-white`}
                style={{ fontSize: "1.2rem", padding: "10px 20px" }}
              >
                {shiftState}
              </Badge>
              <p className="mt-2 small text-muted">
                {formatRuntime(metadata.createdAt)}
              </p>
            </Card.Body>
          </Card>
        </Col>
        <Col md={4}>
          <Card>
            <Card.Body>
              <h5 className="card-title">Current Phase</h5>
              <Badge
                bg="light"
                className={`bg-${getStateBadgeClass(shiftState).replace("bg-", "")} text-white`}
                style={{ fontSize: "1.2rem", padding: "10px 20px" }}
              >
                {phase}
              </Badge>
            </Card.Body>
          </Card>
        </Col>
        <Col md={4}>
          <Card>
            <Card.Body>
              <h5 className="card-title">Runtime</h5>
              <p className="mt-2 small text-muted">
                {formatRuntime(metadata.createdAt)}
              </p>
              <p className="mt-2 small text-muted">
                {metadata.repositoriesChecked} repos checked
              </p>
            </Card.Body>
          </Card>
        </Col>
      </Row>

      {/* Progress Timeline */}
      <Row>
        <Col>
          <Card>
            <Card.Body>
              <h6 className="card-title">Workflow Progress</h6>
              <p className="small text-muted">
                Track the execution path through the state machine
              </p>
              <Table>
                <tbody>
                  {stateOrder.map((state) => renderProgressItem(state))}
                </tbody>
              </Table>
            </Card.Body>
          </Card>
        </Col>
      </Row>

      {/* Findings Section */}
      <Row>
        <Col md={6}>
          <Card>
            <Card.Body>
              <h5 className="card-title">
                Findings ({metadata.findingsDiscovered})
              </h5>
              {renderFindingsTable()}
            </Card.Body>
          </Card>
        </Col>
        <Col md={6}>
          <Card>
            <Card.Body>
              <h5 className="card-title">Evidence Chain</h5>
              {renderEvidenceChain()}
            </Card.Body>
          </Card>
        </Col>
      </Row>

      {/* Action Buttons */}
      <Row>
        <Col>
          <Card>
            <Card.Body>
              <h6 className="card-title">Actions</h6>
              {renderActionButtons()}
              <Button
                variant="danger"
                size="sm"
                className="mt-2"
                onClick={handleEmergencyStop}
                disabled={!runId}
              >
                Emergency Stop
              </Button>
            </Card.Body>
          </Card>
        </Col>
      </Row>

      {/* Scan Results Section (when available) */}
      {scanResults && (
        <Row>
          <Col>
            <Card>
              <Card.Body>
                <h5 className="card-title">Scan Results</h5>
                <p className="small text-muted">
                  Critical: {scanResults.criticalCount} | High:{" "}
                  {scanResults.highCount}| Medium: {scanResults.mediumCount} |
                  Low: {scanResults.lowCount}
                </p>
              </Card.Body>
            </Card>
          </Col>
        </Row>
      )}

      {/* Status Message */}
      {statusMessage && (
        <Row>
          <Col>
            <Alert variant="info">{statusMessage}</Alert>
          </Col>
        </Row>
      )}
    </Container>
  )
}

// ---------------------------------------------------------------------------
// Export for use
// ---------------------------------------------------------------------------

export default NightGuardDashboard
