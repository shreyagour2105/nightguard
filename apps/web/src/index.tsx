// apps/web/src/index.tsx
// NightGuard web frontend - premium security operations dashboard

import React, { useState, useEffect, useRef, useCallback } from "react"
import {
  Container,
  Row,
  Col,
  Card,
  Badge,
  Button,
  Table,
  TableBody,
  TableHeader,
  TableRow,
  TableCell,
  Spinner,
  Alert,
} from "react-bootstrap"
import { v4 as uuidv4 } from "uuid"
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
  type: "advisory" | "scout-decision" | "remediation-plan" | "tirion-session" | "git-diff" | "verification-result" | "sonarqube-analysis" | "pull-request"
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
    isCompleted: state === "REPORTED" || state === "FAILED" || state === "REJECTED" || state === "CANCELLED",
    isRunning: !stateColors[state].bg.includes("500") || state === "TIRION_RUNNING",
  }
}

// ---------------------------------------------------------------------------
// NightGuard Dashboard Component
// ---------------------------------------------------------------------------

interface NightGuardDashboardProps {
  initialRunId?: string
}

export function NightGuardDashboard({ initialRunId }: NightGuardDashboardProps = {}) {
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
  const [scanResults, setScanResults] = useState<any>(null)
  const [findings, setFindings] = useState<any[]>([])
  const [evidenceLinks, setEvidenceLinks] = useState<EvidenceLink[]>([])
  const [statusMessage, setStatusMessage] = useState<string>("")

  const socketRef = useRef<ReturnType<typeof io> | null>(null)
  const mountRef = useRef(true)

  // Connect to socket.io server
  useEffect(() => {
    if (!runId) return

    socketRef.current = io("http://localhost:3000", {
      auth: { runId },
      transports: ["websocket"],
    })

    socketRef.current.on("connect", () => {
      console.log("Socket connected")
    })

    socketRef.current.on("state-updated", (data: any) => {
      console.log("State updated:", data)
      if (data.runId === runId) {
        setShiftState(data.workflow as ShiftStatus)
        setPhase(data.currentPhase as ShiftPhase)
        setMetadata({
          ...metadata,
          ...data,
        })
      }
    })

    return () => {
      socketRef.current?.disconnect()
      mountRef.current = false
    }
  }, [runId])

  // Initial state fetch
  useEffect(() => {
    if (!runId) return

    ;(async () => {
      try {
        const res = await fetch(`/api/shift/${runId}`)
        const data = await res.json()
        setShiftState(data.workflow as ShiftStatus)
        setMetadata(data.metadata || metadata)
        setEvidenceLinks(data.evidenceChain ? [] : []) // Parse from JSON
        setStatusMessage(data.message || "")
      } catch (error) {
        console.error("Failed to fetch initial state:", error)
      }
    })()
  }, [runId])

  // Fetch scan results
  useEffect(() => {
    if (!runId) return

    ;(async () => {
      try {
        const res = await fetch(`/api/scan/${runId}`)
        const data = await res.json()
        setScanResults(data.scanResults)
      } catch (error) {
        console.error("Failed to fetch scan results:", error)
      }
    })()
  }, [runId])

  // Handle emergency stop
  const handleEmergencyStop = useCallback(() => {
    if (!runId) return
    fetch("/api/emergency-stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId }),
    })
  }, [runId])

  // Format runtime
  const formatRuntime = useCallback((start: string): string => {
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
    const { bg } = stateColors[state] || { bg: "#6B7280" }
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

  // Check if state is in progress
  const isStateRunning = useCallback((state: ShiftStatus) => {
    return [
      "DISCOVERING",
      "TRIAGING",
      "PLANNED",
      "WORKTREE_READY",
      "TIRION_RUNNING",
      "PATCH_GENERATED",
      "VERIFYING",
      "SONAR_PENDING",
    ].includes(state)
  }, [])

  // Progress bar percentage
  const getProgressPercentage = useCallback((state: ShiftStatus) => {
    const currentIndex = stateOrder.indexOf(state)
    if (currentIndex === -1) return 0
    return Math.round((currentIndex / (stateOrder.length - 1)) * 100)
  }, [])

  // Render state progress item
  const renderProgressItem = useCallback((state: ShiftStatus) => {
    const { color: bg } = stateColors[state] || { bg: "#6B7280" }
    const percentage = getProgressPercentage(state)
    const isCurrent = state === shiftState
    const completed = stateOrder.indexOf(state) < stateOrder.indexOf(shiftState)

    return (
      <TableRow key={state} className="align-items-center">
        <TableCell>
          <Badge
            variant="light"
            className={`bg-${getStateBadgeClass(state)} text-white`}
            style={{ width: "auto", padding: "0 8px" }}
          >
            {state}
          </Badge>
        </TableCell>
        <TableCell>
          <div className="progress" style={{ height: 8 }}>
            <div
              className={`progress-bar bg-${getStateBadgeClass(state)}`}
              role="progressbar"
              style={{ width: `${percentage}%` }}
              aria-valuemin="0"
              aria-valuemax="100"
            >
              &nbsp;{percentage}%
            </div>
          </div>
        </TableCell>
      </TableRow>
    )
  }, [shiftState, getProgressPercentage, getStateBadgeClass])

  // Render findings table
  const renderFindingsTable = useCallback(() => {
    if (!findings || findings.length === 0) {
      return (
        <Table.Row>
          <TableCell colSpan={7}>
            <Spinner className="spinner-border spinner-border-sm me-2" />
            No findings
          </TableCell>
        </Table.Row>
      )
    }

    return (
      <Table.Bordered>
        <Table.Header>
          <Table.Row>
            <TableCell>Severity</TableCell>
            <TableCell>Package</TableCell>
            <TableCell>Installed</TableCell>
            <TableCell>Fixed</TableCell>
            <TableCell>Advisory</TableCell>
            <TableCell>Source</TableCell>
            <TableCell>Action</TableCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {findings.map((f: any, idx: number) => (
            <Table.Row key={idx}>
              <TableCell>
                <Badge
                  variant={f.severity === "critical" ? "danger" : f.severity === "high" ? "warning" : "secondary"}
                  style={{ fontSize: "0.7rem" }}
                >
                  {f.severity}
                </Badge>
              </TableCell>
              <TableCell>{f.packageName}</TableCell>
              <TableCell>{f.installedVersion}</TableCell>
              <TableCell>{f.fixedVersion || "N/A"}</TableCell>
              <TableCell>{f.title}</TableCell>
              <TableCell>{f.source || "unknown"}</TableCell>
              <TableCell>
                <Button
                  size="sm"
                  variant="link"
                  style={{ fontSize: "0.7rem" }}
                  onClick={() => console.log("View details", f)}
                >
                  View
                </Button>
              </TableCell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Bordered>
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
            <Card.Key idx={key}>
              <Card.Title>{link.description}</Card.Title>
              <Card.Text>
                <small>
                  <strong>Type:</strong> {link.type}
                  &nbsp;&bull;&nbsp;
                  <strong>Timestamp:</strong> {link.timestamp}
                </small>
              </Card.Text>
            </Card.Body>
          ))}
        </Card>
      </Card>
    )
  }, [evidenceLinks])

  // Render action buttons based on state
  const renderActionButtons = useCallback(() => {
    const stateInfo = getStateInfo(shiftState)

    if (stateInfo.isCompleted) {
      return null
    }

    // Different buttons based on current phase
    switch (phase) {
      case "scout":
        return (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShiftState("DISCOVERING")}
            >
              Run Scout
            </Button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => setShiftState("TRIAGING")}
              disabled={findings.length === 0}
            >
              Triage Findings
            </Button>
          </>
        )
      case "remediator":
        return (
          <Button
            variant="primary"
            size="sm"
            onClick={() => setShiftState("WORKTREE_READY")}
            disabled={findings.length === 0}
          >
            Generate Patch via Tirion
          </Button>
        )
      case "gatekeeper":
        return (
          <Button
            variant="success"
            size="sm"
            onClick={() => setShiftState("VERIFIED")}
            disabled={false}
          >
            Validate Patch
          </Button>
        )
      case "report":
        return (
          <Button
            variant="info"
            size="sm"
            onClick={() => setShiftState("REPORTED")}
            disabled={false}
          >
            Generate Morning Report
          </Button>
        )
      default:
        return null
    }
  }, [shiftState, phase, findings.length])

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
                variant="light"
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
                variant="light"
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
                <Table.Row>
                  {stateOrder.map((state) => renderProgressItem(state))}
                </Table.Row>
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
                mt={2}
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
                  Critical: {scanResults.criticalCount} | High: {scanResults.highCount}
                  | Medium: {scanResults.mediumCount} | Low: {scanResults.lowCount}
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
