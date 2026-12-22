import { canonicalDigest, deepFreeze, setOwn } from "../canonical.js"
import { CanonProofValidationError } from "../errors.js"
import { collectTokenIssues, normalizeTokens } from "../validate.js"
import type { ResolutionPolicy } from "./resolution.js"

export type ValueType = "boolean" | "string" | "number" | "enum"
export type TokenValue = boolean | string | number

export interface ExternalTokenDef {
  id: string
  type: ValueType
  source?: "external"
  enumValues?: string[]
}

export interface LlmTokenDef {
  id: string
  type: ValueType
  source: "llm"
  /** Ratified operative question / extraction criterion. Plain declarative text. */
  question: string
  /** Evidence kinds the resolver must be given. */
  evidence: string[]
  resolution: ResolutionPolicy
  enumValues?: string[]
  unit?: string
}

export type TokenDef = ExternalTokenDef | LlmTokenDef

export interface Schema {
  readonly tokens: Readonly<Record<string, TokenDef>>
  readonly digest: string
}

/** Compile and freeze a token vocabulary. Throws CanonProofValidationError on invalid definitions. */
export function defineSchema(tokens: readonly TokenDef[]): Schema {
  const issues = collectTokenIssues(tokens)
  if (issues.length > 0) {
    throw new CanonProofValidationError(`Invalid Gate schema (${issues.length} issue${issues.length === 1 ? "" : "s"})`, issues)
  }
  const normalized = normalizeTokens(tokens).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const record: Record<string, TokenDef> = {}
  for (const token of normalized) setOwn(record, token.id, token)
  const schema: Schema = { tokens: record, digest: canonicalDigest({ tokens: normalized }) }
  return deepFreeze(schema)
}

export function llmTokenEntries(schema: Schema): [string, LlmTokenDef][] {
  return Object.entries(schema.tokens).filter((entry): entry is [string, LlmTokenDef] => entry[1].source === "llm")
}
