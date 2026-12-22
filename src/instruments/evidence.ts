import { canonicalDigest, canonicalize, deepFreeze, isPlainObject } from "../canonical.js"
import { CanonProofError } from "../errors.js"

export interface EvidencePartInput {
  id: string
  kind: string
  content: unknown
}

export interface EvidencePart extends EvidencePartInput {
  /** SHA-256 of the canonical content. */
  digest: string
}

export interface EvidenceBundle {
  readonly parts: readonly EvidencePart[]
  readonly digest: string
}

/** A citation into frozen evidence. `$subject` is reserved for the Dossier subject. */
export interface EvidenceRef {
  partId: string
  quote?: string
  start?: number
  end?: number
}

function normalizeParts(parts: readonly EvidencePartInput[], reserved: readonly string[]): EvidencePart[] {
  if (!Array.isArray(parts)) throw new CanonProofError("INVALID_INPUT", "Evidence parts must be an array")
  const seen = new Set<string>(reserved)
  return parts.map((part, index) => {
    if (!isPlainObject(part)) {
      throw new CanonProofError("INVALID_INPUT", `Evidence part ${index} must be an object`)
    }
    if (typeof part.id !== "string" || part.id.trim() === "") {
      throw new CanonProofError("INVALID_INPUT", `Evidence part ${index} requires a non-empty id`)
    }
    if (typeof part.kind !== "string" || part.kind.trim() === "") {
      throw new CanonProofError("INVALID_INPUT", `Evidence part ${part.id} requires a non-empty kind`)
    }
    if (seen.has(part.id)) {
      throw new CanonProofError("INVALID_INPUT", `Duplicate or reserved evidence part id: ${part.id}`)
    }
    seen.add(part.id)
    if (!("content" in part)) {
      throw new CanonProofError("INVALID_INPUT", `Evidence part ${part.id} requires content`)
    }
    return {
      id: part.id,
      kind: part.kind,
      content: part.content,
      digest: canonicalDigest(part.content),
    }
  })
}

/** Freeze an EvidenceBundle and compute content and bundle digests. */
export function createEvidenceBundle(parts: readonly EvidencePartInput[]): EvidenceBundle {
  const normalized = normalizeParts(parts, [])
  const bundle: EvidenceBundle = {
    parts: normalized,
    digest: canonicalDigest({ parts: normalized }),
  }
  return deepFreeze(bundle)
}

export function findEvidencePart(bundle: EvidenceBundle | undefined, partId: string): EvidencePart | undefined {
  return bundle?.parts.find((part) => part.id === partId)
}

export interface ResolvedEvidence {
  content: unknown
  kind?: string
}

export type EvidenceResolver = (partId: string) => ResolvedEvidence | undefined

export interface GroundingFailure {
  ok: false
  failure: "evidence_missing" | "ungrounded_citation" | "schema_violation"
  message: string
}

export type GroundingResult =
  | { ok: true; refs: EvidenceRef[] }
  | GroundingFailure

function groundText(content: unknown): string {
  return typeof content === "string" ? content : canonicalize(content)
}

/**
 * Validate the shape of citations without access to evidence content.
 * Record aggregators use this structural check; full record verification also grounds
 * every reference against the frozen evidence and enforces allowed kinds.
 */
export function validateEvidenceRefShape(rawRefs: unknown, requireAtLeastOne: boolean): GroundingResult {
  if (!Array.isArray(rawRefs)) {
    return { ok: false, failure: "schema_violation", message: "evidence must be an array" }
  }
  if (requireAtLeastOne && rawRefs.length === 0) {
    return { ok: false, failure: "evidence_missing", message: "At least one grounded evidence reference is required" }
  }
  const refs: EvidenceRef[] = []
  for (let i = 0; i < rawRefs.length; i += 1) {
    const raw: unknown = rawRefs[i]
    if (!isPlainObject(raw) || typeof raw.partId !== "string" || raw.partId === "") {
      return { ok: false, failure: "schema_violation", message: `evidence[${i}] requires a non-empty partId` }
    }
    const extra = Object.keys(raw).find((key) => key !== "partId" && key !== "quote" && key !== "start" && key !== "end")
    if (extra !== undefined) {
      return { ok: false, failure: "schema_violation", message: `evidence[${i}] has unexpected field: ${extra}` }
    }
    if (raw.quote !== undefined && typeof raw.quote !== "string") {
      return { ok: false, failure: "schema_violation", message: `evidence[${i}].quote must be a string` }
    }
    if (raw.start !== undefined && (!Number.isInteger(raw.start) || (raw.start as number) < 0)) {
      return { ok: false, failure: "schema_violation", message: `evidence[${i}].start must be a non-negative integer` }
    }
    if (raw.end !== undefined && (!Number.isInteger(raw.end) || (raw.end as number) < 0)) {
      return { ok: false, failure: "schema_violation", message: `evidence[${i}].end must be a non-negative integer` }
    }
    if ((raw.start === undefined) !== (raw.end === undefined)) {
      return { ok: false, failure: "schema_violation", message: `evidence[${i}] must supply start and end together` }
    }
    const ref: EvidenceRef = { partId: raw.partId }
    if (raw.quote !== undefined) ref.quote = raw.quote as string
    if (raw.start !== undefined && raw.end !== undefined) {
      if ((raw.start as number) > (raw.end as number)) {
        return { ok: false, failure: "ungrounded_citation", message: `Citation start exceeds end: ${raw.partId}` }
      }
      ref.start = raw.start as number
      ref.end = raw.end as number
    }
    refs.push(ref)
  }
  return { ok: true, refs }
}

/**
 * Validate citation structure and grounding against frozen evidence.
 * A reference must name an existing part. When a quote is supplied it must occur in the part;
 * start/end (both or neither) select an exact substring of a textual part and must agree with quote.
 */
export function validateEvidenceRefs(
  rawRefs: unknown,
  resolve: EvidenceResolver,
  options: { requireAtLeastOne: boolean; allowedKinds?: readonly string[] },
): GroundingResult {
  const shape = validateEvidenceRefShape(rawRefs, options.requireAtLeastOne)
  if (!shape.ok) return shape
  const rawArray = rawRefs as Record<string, unknown>[]
  const refs: EvidenceRef[] = []
  for (let i = 0; i < rawArray.length; i += 1) {
    const raw = rawArray[i] as Record<string, unknown>
    const partId = raw.partId as string
    const part = resolve(partId)
    if (part === undefined) {
      return { ok: false, failure: "ungrounded_citation", message: `Citation points to unknown evidence part: ${partId}` }
    }
    if (options.allowedKinds !== undefined && part.kind !== undefined && !options.allowedKinds.includes(part.kind)) {
      return { ok: false, failure: "ungrounded_citation", message: `Citation uses undeclared evidence kind: ${part.kind}` }
    }

    const ref: EvidenceRef = { partId }
    if (raw.start !== undefined && raw.end !== undefined) {
      if (typeof part.content !== "string") {
        return { ok: false, failure: "ungrounded_citation", message: `start/end citation requires textual evidence: ${partId}` }
      }
      const start = raw.start as number
      const end = raw.end as number
      if (start > end || end > part.content.length) {
        return { ok: false, failure: "ungrounded_citation", message: `Citation span is outside evidence part: ${partId}` }
      }
      const slice = part.content.slice(start, end)
      if (raw.quote !== undefined && raw.quote !== slice) {
        return { ok: false, failure: "ungrounded_citation", message: `Quoted text does not match citation span in ${partId}` }
      }
      ref.start = start
      ref.end = end
      ref.quote = slice
    } else if (raw.quote !== undefined) {
      if (!groundText(part.content).includes(raw.quote as string)) {
        return { ok: false, failure: "ungrounded_citation", message: `Quoted text is not present in evidence part: ${partId}` }
      }
      ref.quote = raw.quote as string
    }
    refs.push(ref)
  }
  return { ok: true, refs }
}
