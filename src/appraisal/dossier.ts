import { canonicalDigest, deepFreeze } from "../canonical.js"
import { CanonProofError } from "../errors.js"
import type { EvidencePart, EvidencePartInput, EvidenceResolver } from "../instruments/evidence.js"

export const SUBJECT_PART_ID = "$subject"

export interface Dossier {
  readonly id: string
  readonly subject: { readonly digest: string; readonly content: unknown }
  readonly context: { readonly parts: readonly EvidencePart[] }
  /** Digest binding id, subject content digest and context part digests. */
  readonly digest: string
}

export interface DossierInput {
  id: string
  subject: unknown
  context: readonly EvidencePartInput[]
}

/** Freeze the subject and its context snapshot, computing all digests. */
export function createDossier(input: DossierInput): Dossier {
  if (typeof input.id !== "string" || input.id.trim() === "") {
    throw new CanonProofError("INVALID_INPUT", "Dossier requires a non-empty id")
  }
  if (!("subject" in input)) {
    throw new CanonProofError("INVALID_INPUT", "Dossier requires a subject")
  }
  if (!Array.isArray(input.context)) {
    throw new CanonProofError("INVALID_INPUT", "Dossier context must be an array of parts")
  }
  const seen = new Set<string>([SUBJECT_PART_ID])
  const parts: EvidencePart[] = input.context.map((part, index) => {
    if (part === null || typeof part !== "object") {
      throw new CanonProofError("INVALID_INPUT", `Dossier context part ${index} must be an object`)
    }
    if (typeof part.id !== "string" || part.id.trim() === "") {
      throw new CanonProofError("INVALID_INPUT", `Dossier context part ${index} requires a non-empty id`)
    }
    if (typeof part.kind !== "string" || part.kind.trim() === "") {
      throw new CanonProofError("INVALID_INPUT", `Dossier context part ${part.id} requires a non-empty kind`)
    }
    if (seen.has(part.id)) {
      throw new CanonProofError("INVALID_INPUT", `Duplicate or reserved dossier context part id: ${part.id}`)
    }
    seen.add(part.id)
    if (!("content" in part)) {
      throw new CanonProofError("INVALID_INPUT", `Dossier context part ${part.id} requires content`)
    }
    return { id: part.id, kind: part.kind, content: part.content, digest: canonicalDigest(part.content) }
  })
  const subject = { digest: canonicalDigest(input.subject), content: input.subject }
  const digest = canonicalDigest({ id: input.id, subject: { digest: subject.digest }, context: { parts } })
  return deepFreeze({ id: input.id, subject, context: { parts }, digest })
}

export function dossierResolver(dossier: Dossier): EvidenceResolver {
  return (partId: string) => {
    if (partId === SUBJECT_PART_ID) return { content: dossier.subject.content, kind: "subject" }
    const part = dossier.context.parts.find((candidate) => candidate.id === partId)
    return part === undefined ? undefined : { content: part.content, kind: part.kind }
  }
}
