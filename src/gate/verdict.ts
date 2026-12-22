export type CheckResult = boolean | "unknown"

export interface Check {
  /** Canonical condition label, e.g. `amount|lte|10000`. */
  cond: string
  result: CheckResult
  /** Fact/token that determined this condition when it is known. */
  via?: string
}

export interface Verdict {
  ruleId: string
  ruleVersion: string
  /** SHA-256 of the normalized rule content, binding the verdict to what was executed. */
  ruleDigest: string
  /** SHA-256 of the completed Case this verdict was computed from. */
  caseDigest: string
  /** Digest of the frozen evidence bundle in the Case, when present. */
  evidenceDigest?: string
  rulebookDigest?: string
  status: "pass" | "fail" | "unknown"
  /** Required tokens absent or explicitly missing. */
  missing: string[]
  /** Every unresolved token the rule references, required or optional. */
  unresolved: string[]
  /** Empty when phase 1 stops for insufficiency. */
  checks: Check[]
}
