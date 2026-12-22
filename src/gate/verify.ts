import { canonicalDigest, deepFreeze } from "../canonical.js"
import { normalizeRule } from "../validate.js"
import { conditionLabel, evaluate, type Condition } from "./condition.js"
import type { Case, FactStatus } from "./case.js"
import { ruleDependencyTokens, type Rule } from "./rule.js"
import type { Check, CheckResult, Verdict } from "./verdict.js"

function statusOf(caseRecord: Case, tokenId: string): FactStatus {
  if (!Object.hasOwn(caseRecord.facts, tokenId)) return "missing"
  return caseRecord.facts[tokenId]?.status ?? "missing"
}

function settled(status: FactStatus): boolean {
  return status === "observed" || status === "derived"
}

function check(condition: Condition, caseRecord: Case): Check {
  const result = evaluate(condition, caseRecord)
  return { cond: conditionLabel(condition), result, via: condition.fact }
}

/**
 * Pure Gate kernel. Two phases, never skip phase 1:
 *   1. Sufficiency — every required token must be observed/derived.
 *   2. Kleene satisfaction — fail outranks unknown inside phase 2.
 */
export function verify(rule: Rule, caseRecord: Case): Verdict {
  const ruleDigest = canonicalDigest(normalizeRule(rule))
  const caseDigest = canonicalDigest(caseRecord)
  const binding = {
    ruleDigest,
    caseDigest,
    ...(caseRecord.evidence !== undefined ? { evidenceDigest: caseRecord.evidence.digest } : {}),
  }
  const missing: string[] = []
  const unresolvedRequired: string[] = []
  for (const tokenId of rule.requires) {
    const status = statusOf(caseRecord, tokenId)
    if (status === "missing") missing.push(tokenId)
    else if (status === "unresolved") unresolvedRequired.push(tokenId)
  }
  if (missing.length > 0 || unresolvedRequired.length > 0) {
    const unresolved: string[] = []
    for (const tokenId of ruleDependencyTokens(rule)) {
      if (!unresolved.includes(tokenId) && statusOf(caseRecord, tokenId) === "unresolved") unresolved.push(tokenId)
    }
    return deepFreeze({
      ruleId: rule.id,
      ruleVersion: rule.version,
      ...binding,
      status: "unknown" as const,
      missing,
      unresolved,
      checks: [],
    })
  }

  // Phase 1 passed. Every missing fact from here is optional (closed-world false);
  // unresolved optional tokens stay unknown.
  const allChecks = [...rule.all.map((condition) => check(condition, caseRecord))]
  const anyChecks = rule.any.map((branch) => branch.map((condition) => check(condition, caseRecord)))
  const noneChecks = [...rule.none.map((condition) => check(condition, caseRecord))]

  let status: Verdict["status"]
  let checks: Check[]
  const allResults = allChecks.map((item) => item.result)
  const noneResults = noneChecks.map((item) => item.result)

  if (allResults.some((result) => result === false) || noneResults.some((result) => result === true)) {
    status = "fail"
    checks = [...allChecks, ...anyChecks.flat(), ...noneChecks]
  } else if (rule.any.length > 0) {
    const branchResults: CheckResult[] = anyChecks.map((branch) => {
      // Each branch is an AND of conditions under Kleene logic.
      if (branch.some((item) => item.result === false)) return false
      if (branch.some((item) => item.result === "unknown")) return "unknown"
      return true
    })
    if (branchResults.some((result) => result === true)) {
      if (allResults.some((result) => result === "unknown") || noneResults.some((result) => result === "unknown")) {
        status = "unknown"
      } else {
        status = "pass"
      }
    } else if (branchResults.some((result) => result === "unknown")) {
      status = "unknown"
    } else {
      status = "fail"
    }
    checks = [...allChecks, ...anyChecks.flat(), ...noneChecks]
  } else if (allResults.some((result) => result === "unknown") || noneResults.some((result) => result === "unknown")) {
    status = "unknown"
    checks = [...allChecks, ...anyChecks.flat(), ...noneChecks]
  } else {
    status = "pass"
    checks = [...allChecks, ...anyChecks.flat(), ...noneChecks]
  }

  const unresolved: string[] = []
  for (const tokenId of ruleDependencyTokens(rule)) {
    if (!unresolved.includes(tokenId) && statusOf(caseRecord, tokenId) === "unresolved") unresolved.push(tokenId)
  }
  return deepFreeze({
    ruleId: rule.id,
    ruleVersion: rule.version,
    ...binding,
    status,
    missing: [],
    unresolved,
    checks,
  })
}
