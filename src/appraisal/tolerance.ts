import { canonicalDigest, deepFreeze } from "../canonical.js"
import { CanonProofValidationError } from "../errors.js"
import type { ToleranceCondition } from "../instruments/stats.js"
import type { JudgeProfile } from "../instruments/judge.js"
import {
  collectAppraisalPlanIssues,
  collectStandardIssues,
  normalizeJudgeProfile,
  normalizeStandard,
} from "../validate.js"
import type { Standard } from "./standard.js"

export interface TolerancePolicy {
  id: string
  version: string
  /** Fixed planned design per pinned judge profile in v1. */
  samplesPerJudge: number
  /** Minimum valid readings required for any determination. */
  minValid: number
  /**
   * Optional declared minimum valid readings per planned judge profile.
   * Even when omitted, every planned profile must contribute at least one valid reading.
   */
  minValidPerJudge?: number
  /** Every stability condition must hold, or the determination is void (`tolerance_exceeded`). */
  stability: ToleranceCondition[]
  /** Every condition must hold for `pass`. */
  accept: ToleranceCondition[]
  /** Every condition must hold for `fail`. */
  reject: ToleranceCondition[]
}

export interface AppraisalPlan {
  readonly standard: Standard
  readonly standardDigest: string
  readonly judges: readonly JudgeProfile[]
  readonly digest: string
}

/** Validate, normalize and freeze a standard without binding judges. */
export function defineStandard(standard: Standard): Standard {
  const issues = collectStandardIssues(standard)
  if (issues.length > 0) {
    throw new CanonProofValidationError(`Invalid Appraisal standard (${issues.length} issue${issues.length === 1 ? "" : "s"})`, issues)
  }
  return deepFreeze(normalizeStandard(standard))
}

/** Bind a standard version and its tolerance policy to an ordered panel of authorized, pinned judges. */
export function defineAppraisalPlan(standard: Standard, judges: readonly JudgeProfile[]): AppraisalPlan {
  const issues = [...collectStandardIssues(standard), ...collectAppraisalPlanIssues(standard, judges)]
  if (issues.length > 0) {
    throw new CanonProofValidationError(`Invalid Appraisal plan (${issues.length} issue${issues.length === 1 ? "" : "s"})`, issues)
  }
  const normalizedStandard = normalizeStandard(standard)
  const normalizedJudges = judges.map(normalizeJudgeProfile)
  const standardDigest = canonicalDigest(normalizedStandard)
  const digest = canonicalDigest({ standardDigest, judges: normalizedJudges })
  return deepFreeze({ standard: normalizedStandard, standardDigest, judges: normalizedJudges, digest })
}
