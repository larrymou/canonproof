import { isPlainObject } from "../canonical.js"
import { dossierResolver } from "../appraisal/dossier.js"
import type { Dossier } from "../appraisal/dossier.js"
import type { Standard } from "../appraisal/standard.js"
import type { LlmTokenDef, TokenValue } from "../gate/schema.js"
import {
  findEvidencePart,
  validateEvidenceRefs,
  type EvidenceBundle,
  type EvidenceRef,
} from "./evidence.js"
import type { InvalidFailure } from "./judge.js"

/** v1 Appraisal rubrics have one numeric (bounded or ordinal) dimension. */
export type ReadingValue = number

export interface Reading {
  targetKind: "appraisal"
  standardId: string
  standardVersion: string
  dossierDigest: string
  judgeProfileId: string
  judgeProfileVersion: string
  actualModelVersion?: string
  sampleIndex: number
  seed?: string | number
  value: ReadingValue
  evidence: EvidenceRef[]
  valid: true
  /** Digest of the exact policy-free JudgeRequest (including derived per-sample seed). */
  requestDigest: string
  /** Digest of the exact raw provider output carried in `rawOutput`. */
  rawDigest: string
  /**
   * Canonicalized raw provider output (normally the assistant message string, or the
   * structured object returned by a custom port). Runner-produced readings always carry it.
   */
  rawOutput?: unknown
}

export interface TokenReading {
  targetKind: "gate_token"
  tokenId: string
  schemaDigest: string
  evidenceDigest: string
  judgeProfileId: string
  judgeProfileVersion: string
  actualModelVersion?: string
  sampleIndex: number
  seed?: string | number
  /** Typed finding; null is an honest abstention (a valid reading that supplies no value). */
  value: TokenValue | null
  evidence: EvidenceRef[]
  valid: true
  /** Digest of the exact policy-free JudgeRequest (including derived per-sample seed). */
  requestDigest: string
  /** Digest of the exact raw provider output carried in `rawOutput`. */
  rawDigest: string
  /**
   * Canonicalized raw provider output (normally the assistant message string, or the
   * structured object returned by a custom port). Runner-produced readings always carry it.
   */
  rawOutput?: unknown
}

export interface InvalidAttempt {
  targetKind: "gate_token" | "appraisal"
  /** tokenId for Gate, standardId for Appraisal. */
  targetId: string
  /** schemaDigest for Gate, standardVersion for Appraisal. */
  targetVersion: string
  /** evidenceDigest for Gate, dossierDigest for Appraisal. */
  inputDigest: string
  judgeProfileId: string
  judgeProfileVersion: string
  /** Runtime model version reported by the provider, when one was received. */
  actualModelVersion?: string
  sampleIndex: number
  seed?: string | number
  valid: false
  failure: InvalidFailure
  /** Digest of the exact policy-free JudgeRequest (including derived per-sample seed). */
  requestDigest: string
  rawDigest?: string
  /** Raw provider output for drift and parse/grounding failures; absent for transport failures. */
  rawOutput?: unknown
}

export type Attempt = Reading | TokenReading | InvalidAttempt

export interface ParsedGateReading {
  value: TokenValue | null
  evidence: EvidenceRef[]
}

export type ParseResult<T> =
  | { ok: true; reading: T }
  | { ok: false; failure: "malformed_output" | "schema_violation" | "evidence_missing" | "ungrounded_citation"; message: string }

/** Decode raw provider output into a JSON object. Strings may be plain JSON or one fenced JSON block. */
export function decodeRawOutput(raw: unknown): ParseResult<Record<string, unknown>> {
  let value = raw
  if (typeof raw === "string") {
    let text = raw.trim()
    const fence = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/i.exec(text)
    if (fence !== null) text = (fence[1] as string).trim()
    try {
      value = JSON.parse(text) as unknown
    } catch {
      return { ok: false, failure: "malformed_output", message: "Raw output is not valid JSON" }
    }
  }
  if (!isPlainObject(value)) {
    return { ok: false, failure: "schema_violation", message: "Raw output must be a JSON object" }
  }
  return { ok: true, reading: value }
}

function evidenceResult(
  raw: Record<string, unknown>,
  requireAtLeastOne: boolean,
  resolve: Parameters<typeof validateEvidenceRefs>[1],
  allowedKinds?: readonly string[],
): ParseResult<EvidenceRef[]> {
  if (!Object.hasOwn(raw, "evidence")) {
    return { ok: false, failure: "schema_violation", message: "Raw output requires an evidence array (empty only when allowed)" }
  }
  const rawRefs = raw.evidence
  const grounded =
    allowedKinds === undefined
      ? validateEvidenceRefs(rawRefs, resolve, { requireAtLeastOne })
      : validateEvidenceRefs(rawRefs, resolve, { requireAtLeastOne, allowedKinds })
  if (!grounded.ok) return { ok: false, failure: grounded.failure, message: grounded.message }
  return { ok: true, reading: grounded.refs }
}

/** Parse and ground one Gate token reading. Never interprets model prose as a decision. */
export function parseGateTokenOutput(
  raw: unknown,
  token: LlmTokenDef,
  evidence: EvidenceBundle,
): ParseResult<ParsedGateReading> {
  const decoded = decodeRawOutput(raw)
  if (!decoded.ok) return decoded
  const obj = decoded.reading
  const extra = Object.keys(obj).find((key) => key !== "value" && key !== "evidence")
  if (extra !== undefined) {
    return { ok: false, failure: "schema_violation", message: `Unexpected token output field: ${extra}` }
  }
  if (!Object.hasOwn(obj, "value")) {
    return { ok: false, failure: "schema_violation", message: "Token output requires a value field (null for abstention)" }
  }
  const value = obj.value
  if (value !== null) {
    switch (token.type) {
      case "boolean":
        if (typeof value !== "boolean") return { ok: false, failure: "schema_violation", message: "Expected a boolean token value" }
        break
      case "number":
        if (typeof value !== "number" || !Number.isFinite(value)) {
          return { ok: false, failure: "schema_violation", message: "Expected a finite numeric token value" }
        }
        break
      case "enum":
        if (typeof value !== "string" || !(token.enumValues ?? []).includes(value)) {
          return { ok: false, failure: "schema_violation", message: "Expected an enum token value from the declared allowed values" }
        }
        break
      case "string":
        if (typeof value !== "string") return { ok: false, failure: "schema_violation", message: "Expected a string token value" }
        break
    }
  }
  const grounded = evidenceResult(
    obj,
    value !== null,
    (partId) => {
      const part = findEvidencePart(evidence, partId)
      return part === undefined ? undefined : { content: part.content, kind: part.kind }
    },
    token.evidence,
  )
  if (!grounded.ok) return grounded
  return { ok: true, reading: { value: value as TokenValue | null, evidence: grounded.reading } }
}

/** Parse and ground one Appraisal reading against the pinned rubric scale. */
export function parseAppraisalOutput(
  raw: unknown,
  standard: Standard,
  dossier: Dossier,
): ParseResult<{ value: ReadingValue; evidence: EvidenceRef[] }> {
  const decoded = decodeRawOutput(raw)
  if (!decoded.ok) return decoded
  const obj = decoded.reading
  const extra = Object.keys(obj).find((key) => key !== "value" && key !== "evidence")
  if (extra !== undefined) {
    return { ok: false, failure: "schema_violation", message: `Unexpected appraisal output field: ${extra}` }
  }
  const value = obj.value
  const { scale, evidence: evidenceMode } = standard.rubric
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { ok: false, failure: "schema_violation", message: "Appraisal output requires a finite numeric value" }
  }
  if (value < scale.min || value > scale.max) {
    return { ok: false, failure: "schema_violation", message: `Grade ${value} is off the ratified scale [${scale.min}, ${scale.max}]` }
  }
  if ((scale.type === "integer" || scale.type === "ordinal") && !Number.isInteger(value)) {
    return { ok: false, failure: "schema_violation", message: "Integer/ordinal rubric grades must be whole numbers" }
  }
  const grounded = evidenceResult(obj, evidenceMode === "required", dossierResolver(dossier))
  if (!grounded.ok) return grounded
  return { ok: true, reading: { value, evidence: grounded.reading } }
}
