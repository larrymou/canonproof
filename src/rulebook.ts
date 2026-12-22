import { canonicalDigest, deepFreeze, setOwn } from "./canonical.js"
import { CanonProofError, CanonProofValidationError } from "./errors.js"
import { collectRulebookIssues, normalizeRule, normalizeStandard } from "./validate.js"
import type { Schema } from "./gate/schema.js"
import type { NormalizedRule, Rule } from "./gate/rule.js"
import type { Case } from "./gate/case.js"
import type { Verdict } from "./gate/verdict.js"
import { verify } from "./gate/verify.js"
import type { Standard } from "./appraisal/standard.js"

export interface BatchVerdict {
  byRule: Record<string, Verdict>
  /** Union of missing required tokens across all rules in rulebook order. */
  missingGlobal: string[]
  /** Union of unresolved tokens across all rules in rulebook order. */
  unresolvedGlobal: string[]
}

export interface Rulebook {
  readonly schema: Schema
  readonly gates: readonly NormalizedRule[]
  readonly standards: readonly Standard[]
  readonly digest: string
  /** Pure batch verification over a completed Case. */
  verify(caseRecord: Case): BatchVerdict
  verifyOne(ruleId: string, caseRecord: Case): Verdict
}

/** Compile, validate and freeze a ratified rulebook (schema + Gate rules + Appraisal standards). */
export function defineRulebook(
  schema: Schema,
  gates: readonly Rule[],
  standards: readonly Standard[] = [],
): Rulebook {
  const issues = collectRulebookIssues(schema, gates, standards)
  if (issues.length > 0) {
    throw new CanonProofValidationError(`Invalid rulebook (${issues.length} issue${issues.length === 1 ? "" : "s"})`, issues)
  }
  const normalizedGates = gates.map(normalizeRule)
  const normalizedStandards = standards.map(normalizeStandard)
  const digest = canonicalDigest({
    schemaDigest: schema.digest,
    gates: normalizedGates,
    standards: normalizedStandards,
  })
  const withDigest = (verdict: Verdict): Verdict => deepFreeze({ ...verdict, rulebookDigest: digest })
  const verifyOne = (ruleId: string, caseRecord: Case): Verdict => {
    const rule = normalizedGates.find((candidate) => candidate.id === ruleId)
    if (rule === undefined) throw new CanonProofError("UNKNOWN_RULE", `Rule ${ruleId} is not in this rulebook`)
    return withDigest(verify(rule, caseRecord))
  }
  const rulebook: Rulebook = {
    schema,
    gates: normalizedGates,
    standards: normalizedStandards,
    digest,
    verify(caseRecord: Case): BatchVerdict {
      const byRule: Record<string, Verdict> = {}
      const missingGlobal: string[] = []
      const unresolvedGlobal: string[] = []
      for (const rule of normalizedGates) {
        const verdict = withDigest(verify(rule, caseRecord))
        setOwn(byRule, rule.id, verdict)
        for (const tokenId of verdict.missing) if (!missingGlobal.includes(tokenId)) missingGlobal.push(tokenId)
        for (const tokenId of verdict.unresolved) if (!unresolvedGlobal.includes(tokenId)) unresolvedGlobal.push(tokenId)
      }
      return deepFreeze({ byRule, missingGlobal, unresolvedGlobal })
    },
    verifyOne,
  }
  return deepFreeze(rulebook)
}
