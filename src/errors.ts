export type ErrorCode =
  | "INVALID_DEFINITION"
  | "INVALID_PLAN"
  | "INVALID_INPUT"
  | "UNKNOWN_TOKEN"
  | "UNKNOWN_RULE"
  | "UNAUTHORIZED_ATTEMPT"
  | "MALFORMED_ATTEMPT"
  | "NON_CANONICAL_VALUE"

export class CanonProofError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, message: string) {
    super(message)
    this.name = "CanonProofError"
    this.code = code
  }
}

export interface Issue {
  code: string
  path: string
  message: string
}

export class CanonProofValidationError extends CanonProofError {
  readonly issues: Issue[]

  constructor(message: string, issues: Issue[]) {
    super("INVALID_DEFINITION", message)
    this.name = "CanonProofValidationError"
    this.issues = issues
  }
}
