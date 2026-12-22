import { canonicalize } from "../canonical.js"

export type ComparisonOp = "gte" | "lte" | "gt" | "lt" | "eq" | "neq"

/**
 * Closed declarative predicate over summary statistics of recorded readings.
 * No callbacks, model calls or executable expressions.
 */
export interface ToleranceCondition {
  stat: string
  op: ComparisonOp
  value: number | string | boolean
}

export type CheckValue = number | string | boolean | null

export interface ToleranceCheck {
  /** Stable canonical label: `stat|op|value`. */
  cond: string
  stat: string
  op: ComparisonOp
  expected: number | string | boolean
  observed: CheckValue
  result: boolean | "unknown"
  group?: "stability" | "accept" | "reject" | "resolution"
}

export const COMPARISON_OPS: readonly ComparisonOp[] = ["gte", "lte", "gt", "lt", "eq", "neq"]

export const TOKEN_CATEGORICAL_STATS = ["agreement"] as const
export const TOKEN_NUMERIC_STATS = [
  "agreement",
  "maxDelta",
  "range",
  "min",
  "max",
  "mean",
  "median",
  "stdev",
] as const
export const APPRAISAL_STATS = ["min", "max", "range", "mean", "median", "stdev", "agreement"] as const

export function conditionLabel(condition: ToleranceCondition): string {
  return `${condition.stat}|${condition.op}|${canonicalize(condition.value)}`
}

export function compareObserved(op: ComparisonOp, observed: number | string | boolean, expected: number | string | boolean): boolean {
  switch (op) {
    case "gte":
      return typeof observed === "number" && typeof expected === "number" && observed >= expected
    case "lte":
      return typeof observed === "number" && typeof expected === "number" && observed <= expected
    case "gt":
      return typeof observed === "number" && typeof expected === "number" && observed > expected
    case "lt":
      return typeof observed === "number" && typeof expected === "number" && observed < expected
    case "eq":
      return observed === expected
    case "neq":
      return observed !== expected
  }
}

export function evaluateToleranceCondition(
  condition: ToleranceCondition,
  stats: Readonly<Record<string, number | null>>,
  group?: ToleranceCheck["group"],
): ToleranceCheck {
  const observed = Object.hasOwn(stats, condition.stat) ? (stats[condition.stat] ?? null) : null
  let result: boolean | "unknown"
  if (observed === null) {
    result = "unknown"
  } else if (typeof observed !== typeof condition.value) {
    result = "unknown"
  } else {
    result = compareObserved(condition.op, observed, condition.value)
  }
  const check: ToleranceCheck = {
    cond: conditionLabel(condition),
    stat: condition.stat,
    op: condition.op,
    expected: condition.value,
    observed,
    result,
  }
  if (group !== undefined) check.group = group
  return check
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const n = sorted.length
  if (n === 0) return Number.NaN
  const middle = Math.floor(n / 2)
  if (n % 2 === 1) return sorted[middle] as number
  return ((sorted[middle - 1] as number) + (sorted[middle] as number)) / 2
}

export function agreement(values: readonly unknown[]): number {
  if (values.length === 0) return Number.NaN
  const counts = new Map<string, number>()
  for (const value of values) {
    const key = canonicalize(value)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return Math.max(...counts.values()) / values.length
}

/** Deterministic numeric statistics. `agreement` is the proportion of readings equal to the mode. */
export function numericStats(values: readonly number[]): Record<string, number | null> {
  if (values.length === 0) {
    return { min: null, max: null, range: null, maxDelta: null, mean: null, median: null, stdev: null, agreement: null }
  }
  let min = values[0] as number
  let max = min
  let sum = 0
  for (const value of values) {
    if (value < min) min = value
    if (value > max) max = value
    sum += value
  }
  const mean = sum / values.length
  let squared = 0
  for (const value of values) squared += (value - mean) ** 2
  const stdev = Math.sqrt(squared / values.length)
  return {
    min,
    max,
    range: max - min,
    maxDelta: max - min,
    mean,
    median: median(values),
    stdev,
    agreement: agreement(values),
  }
}

export function categoricalStats(values: readonly (boolean | string)[]): Record<string, number | null> {
  return { agreement: values.length === 0 ? null : agreement(values) }
}

/** Sorted value distribution for canonical reports. */
export function numericDistribution(values: readonly number[]): { value: number; count: number }[] {
  const counts = new Map<number, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([value, count]) => ({ value, count }))
}

export function tokenDistribution(
  values: readonly (boolean | string | number)[],
): { value: boolean | string | number; count: number }[] {
  const counts = new Map<string, { value: boolean | string | number; count: number }>()
  for (const value of values) {
    const key = canonicalize(value)
    const entry = counts.get(key)
    if (entry === undefined) counts.set(key, { value, count: 1 })
    else entry.count += 1
  }
  return [...counts.values()].sort((a, b) => {
    const ka = canonicalize(a.value)
    const kb = canonicalize(b.value)
    return ka < kb ? -1 : ka > kb ? 1 : 0
  })
}

/** Numeric representative used when numeric token readings satisfy their declared precision policy. */
export function numericRepresentative(values: readonly number[]): number {
  return median(values)
}

/** Unique modal value for categorical readings; null when there is no unique mode. */
export function uniqueMode<T extends boolean | string>(values: readonly T[]): T | null {
  const counts = new Map<string, { value: T; count: number }>()
  for (const value of values) {
    const key = canonicalize(value)
    const entry = counts.get(key)
    if (entry === undefined) counts.set(key, { value, count: 1 })
    else entry.count += 1
  }
  const ranked = [...counts.values()].sort((a, b) => b.count - a.count)
  const top = ranked[0]
  if (top === undefined) return null
  const tied = ranked.filter((entry) => entry.count === top.count)
  return tied.length === 1 ? top.value : null
}
