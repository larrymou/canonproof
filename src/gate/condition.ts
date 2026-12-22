import { canonicalize } from "../canonical.js"
import type { Case } from "./case.js"
import type { CheckResult } from "./verdict.js"

export type ScalarValue = boolean | string | number

export type Condition =
  | { fact: string; op: "present" }
  | { fact: string; op: "eq" | "neq"; value: ScalarValue }
  | { fact: string; op: "in"; value: ScalarValue[] }
  | { fact: string; op: "matches"; value: string }
  | { fact: string; op: "gte" | "lte"; value: number }

export type ConditionOp = Condition["op"]

export const CONDITION_OPS: readonly ConditionOp[] = ["present", "eq", "neq", "in", "matches", "gte", "lte"]

/** Stable canonical condition label used in the check tree. */
export function conditionLabel(condition: Condition): string {
  if (condition.op === "present") return `${condition.fact}|present`
  return `${condition.fact}|${condition.op}|${canonicalize(condition.value)}`
}

/**
 * Pure three-valued evaluation of one condition over recorded facts.
 * A `missing` fact is closed-world false (phase 1 already removed missing required tokens).
 * An `unresolved` fact is always unknown, never false. Only observed/derived facts can yield true.
 */
export function evaluate(condition: Condition, caseRecord: Case): CheckResult {
  const fact = Object.hasOwn(caseRecord.facts, condition.fact) ? caseRecord.facts[condition.fact] : undefined
  const status = fact?.status ?? "missing"
  if (status === "unresolved") return "unknown"
  if (status === "missing") return false
  if (status !== "observed" && status !== "derived") return "unknown"
  const value = fact?.value
  if (condition.op !== "present" && value === undefined) return "unknown"
  switch (condition.op) {
    case "present":
      return true
    case "eq":
      return value === condition.value
    case "neq":
      return value !== condition.value
    case "in":
      return condition.value.includes(value as ScalarValue)
    case "matches":
      if (typeof value !== "string") return "unknown"
      try {
        return new RegExp(condition.value).test(value)
      } catch {
        return "unknown"
      }
    case "gte":
      if (typeof value !== "number" || !Number.isFinite(value)) return "unknown"
      return value >= condition.value
    case "lte":
      if (typeof value !== "number" || !Number.isFinite(value)) return "unknown"
      return value <= condition.value
  }
}
