import type { Condition } from "./condition.js"

export interface Rule {
  id: string
  version: string
  /** Ratified plain-text purpose. Documentation and audit context, never executable. */
  intent: string
  requires: string[]
  optional?: string[]
  all: Condition[]
  /** Disjunctive normal form: each branch is an AND of conditions. */
  any: Condition[][]
  none: Condition[]
}

export interface NormalizedRule extends Rule {
  optional: string[]
}

/**
 * Tokens a rule actually depends on, in declaration order:
 * - every required token (phase 1 checks it even if no condition mentions it);
 * - optional tokens that occur in at least one condition.
 * An optional token that no condition uses is inert and is never resolved or reported.
 */
export function ruleDependencyTokens(rule: Rule): string[] {
  const conditionTokens = new Set<string>()
  for (const condition of rule.all) conditionTokens.add(condition.fact)
  for (const branch of rule.any) for (const condition of branch) conditionTokens.add(condition.fact)
  for (const condition of rule.none) conditionTokens.add(condition.fact)
  const required = new Set(rule.requires)
  const dependencies: string[] = []
  for (const tokenId of [...rule.requires, ...(rule.optional ?? [])]) {
    if (!dependencies.includes(tokenId) && (required.has(tokenId) || conditionTokens.has(tokenId))) {
      dependencies.push(tokenId)
    }
  }
  return dependencies
}
