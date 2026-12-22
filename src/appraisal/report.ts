import type { ToleranceCheck } from "../instruments/stats.js"
import type { Attempt } from "../instruments/reading.js"

export type AppraisalReason =
  | "missing_context"
  | "insufficient_valid_readings"
  | "tolerance_exceeded"
  | "indeterminate"
  | "instrument_drift"

export interface AppraisalProfileSummary {
  profileId: string
  profileVersion: string
  validReadings: number
  invalidAttempts: number
  values: number[]
}

export interface AppraisalSummary {
  validReadings: number
  invalidAttempts: number
  distribution: { value: number; count: number }[]
  byProfile: Record<string, AppraisalProfileSummary>
  statistics: Record<string, number | null>
}

export interface AppraisalReport {
  standardId: string
  standardVersion: string
  standardDigest: string
  toleranceId: string
  toleranceVersion: string
  planDigest: string
  dossierDigest: string
  panel: { profileId: string; profileVersion: string }[]
  attempts: Attempt[]
  summary: AppraisalSummary
  checks: ToleranceCheck[]
  status: "pass" | "fail" | "unknown"
  reason?: AppraisalReason
  missingContext?: string[]
  /** SHA-256 over the canonical report body without this field. */
  reportDigest: string
}
