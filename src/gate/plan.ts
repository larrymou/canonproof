import { canonicalDigest, deepFreeze, setOwn } from "../canonical.js"
import { CanonProofValidationError } from "../errors.js"
import { collectGatePlanIssues, normalizeJudgeProfile } from "../validate.js"
import type { JudgeProfile } from "../instruments/judge.js"
import { llmTokenEntries, type Schema } from "./schema.js"

/** Instance-authorized, pinned instrument panel for every LLM-resolved token in a schema. */
export interface GatePlan {
  readonly schema: Schema
  readonly schemaDigest: string
  readonly instruments: Readonly<Record<string, readonly JudgeProfile[]>>
  readonly digest: string
}

export function defineGatePlan(
  schema: Schema,
  instruments: Readonly<Record<string, readonly JudgeProfile[]>>,
): GatePlan {
  const issues = collectGatePlanIssues(schema, instruments)
  if (issues.length > 0) {
    throw new CanonProofValidationError(`Invalid Gate plan (${issues.length} issue${issues.length === 1 ? "" : "s"})`, issues)
  }
  const normalized: Record<string, JudgeProfile[]> = {}
  for (const [tokenId] of llmTokenEntries(schema)) {
    setOwn(normalized, tokenId, (instruments[tokenId] ?? []).map(normalizeJudgeProfile))
  }
  const digest = canonicalDigest({ schemaDigest: schema.digest, instruments: normalized })
  return deepFreeze({ schema, schemaDigest: schema.digest, instruments: normalized, digest })
}
