import type { EvidenceBundle } from "./evidence.js"
import type { LlmTokenDef } from "../gate/schema.js"
import type { Standard } from "../appraisal/standard.js"
import type { Dossier } from "../appraisal/dossier.js"

export interface JudgeParams {
  temperature?: number
  topP?: number
  seed?: string | number
  maxOutputTokens?: number
}

/** Content-addressed reference to a structured output schema or parser implementation. */
export interface ArtifactRef {
  id: string
  version: string
  digest: string
}

/**
 * The versioned measuring instrument. It is operational configuration authorized by the instance,
 * not part of the ratified rule or rubric.
 */
export interface JudgeProfile {
  id: string
  version: string
  kind: "model" | "human"
  model?: string
  modelVersion?: string
  promptId?: string
  promptDigest?: string
  params?: JudgeParams
  outputSchema?: ArtifactRef
  parser?: ArtifactRef
  qualification?: string
}

/** The Gate task exposed to an instrument. Resolution policy is deliberately not included. */
export type GateTokenInstrument = Pick<
  LlmTokenDef,
  "id" | "type" | "source" | "question" | "evidence" | "enumValues" | "unit"
>

/** The Appraisal criterion exposed to an instrument. Tolerance is deliberately not included. */
export type AppraisalCriterion = Omit<Standard, "tolerance">

/** Strip evaluation policy before a Gate task crosses the JudgePort boundary. */
export function gateTokenInstrument(token: LlmTokenDef): GateTokenInstrument {
  const task: GateTokenInstrument = {
    id: token.id,
    type: token.type,
    source: "llm",
    question: token.question,
    evidence: [...token.evidence],
  }
  if (token.enumValues !== undefined) task.enumValues = [...token.enumValues]
  if (token.unit !== undefined) task.unit = token.unit
  return task
}

/** Strip tolerance thresholds before an Appraisal task crosses the JudgePort boundary. */
export function appraisalCriterion(standard: Standard): AppraisalCriterion {
  return {
    id: standard.id,
    version: standard.version,
    intent: standard.intent,
    rubric: {
      dimension: standard.rubric.dimension,
      scale: { ...standard.rubric.scale },
      anchors: { ...standard.rubric.anchors },
      evidence: standard.rubric.evidence,
    },
    context: [...standard.context],
  }
}

export type InvalidFailure =
  | "refused"
  | "timeout"
  | "transport_error"
  | "malformed_output"
  | "schema_violation"
  | "evidence_missing"
  | "ungrounded_citation"
  | "version_drift"

export const INVALID_FAILURES: readonly InvalidFailure[] = [
  "refused",
  "timeout",
  "transport_error",
  "malformed_output",
  "schema_violation",
  "evidence_missing",
  "ungrounded_citation",
  "version_drift",
]

export interface GateTokenJudgeRequest {
  kind: "gate_token"
  profile: JudgeProfile
  token: GateTokenInstrument
  schemaDigest: string
  evidence: EvidenceBundle
  sampleIndex: number
}

export interface AppraisalJudgeRequest {
  kind: "appraisal"
  profile: JudgeProfile
  standard: AppraisalCriterion
  dossier: Dossier
  sampleIndex: number
}

export type JudgeRequest = GateTokenJudgeRequest | AppraisalJudgeRequest

export interface JudgeResponse {
  /** Raw provider output: an object or a string (including a JSON string). The module parses it. */
  output: unknown
  actualModelVersion?: string
}

/** The only model/human I/O edge. Adapters live outside the pure kernels. */
export interface JudgePort {
  read(request: JudgeRequest): Promise<JudgeResponse>
}

export class JudgeRefusalError extends Error {
  readonly failure = "refused" as const
  constructor(message = "Judge refused to answer") {
    super(message)
    this.name = "JudgeRefusalError"
  }
}

export class JudgeTimeoutError extends Error {
  readonly failure = "timeout" as const
  constructor(message = "Judge timed out") {
    super(message)
    this.name = "JudgeTimeoutError"
  }
}

export class JudgeTransportError extends Error {
  readonly failure = "transport_error" as const
  constructor(message = "Judge transport failed") {
    super(message)
    this.name = "JudgeTransportError"
  }
}
