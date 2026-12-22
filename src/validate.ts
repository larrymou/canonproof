import { canonicalDigest, canonicalize, isPlainObject, setOwn } from "./canonical.js"
import type { Issue } from "./errors.js"
import type { Schema, TokenDef, LlmTokenDef, ExternalTokenDef, ValueType } from "./gate/schema.js"
import type { Condition, ScalarValue } from "./gate/condition.js"
import type { Rule } from "./gate/rule.js"
import type { ResolutionPolicy, AgreementConditionInput } from "./gate/resolution.js"
import type { GatePlan } from "./gate/plan.js"
import type { JudgeProfile, JudgeParams } from "./instruments/judge.js"
import {
  APPRAISAL_STATS,
  COMPARISON_OPS,
  TOKEN_CATEGORICAL_STATS,
  TOKEN_NUMERIC_STATS,
  type ComparisonOp,
  type ToleranceCondition,
} from "./instruments/stats.js"
import type { Standard } from "./appraisal/standard.js"
import type { TolerancePolicy } from "./appraisal/tolerance.js"
import type { AppraisalPlan } from "./appraisal/tolerance.js"
import { APPRAISAL_OUTPUT_SCHEMA_REF, STRUCTURED_PARSER_REFS, instrumentBindingIssues } from "./instruments/registry.js"
import {
  APPRAISAL_OUTPUT_SCHEMA_ID,
  APPRAISAL_OUTPUT_SCHEMA_VERSION,
  GATE_TOKEN_OUTPUT_SCHEMA_ID,
  GATE_TOKEN_OUTPUT_SCHEMA_VERSION,
  findPromptDefinition,
} from "./instruments/templates.js"

export interface Valid {
  valid: true
}

export type ValidationResult = Valid | Issue[]

export function isValid(result: ValidationResult): result is Valid {
  return !Array.isArray(result)
}

const VALID: Valid = Object.freeze({ valid: true })

class Collector {
  readonly issues: Issue[] = []

  add(code: string, path: string, message: string): void {
    this.issues.push({ code, path, message })
  }
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== ""
}

const EXECUTABLE_MARKERS = [/```/, /<script\b/i, /<\/script>/i, /javascript\s*:/i, /\{\{/, /\}\}/, /\{%/, /%\}/]

/** Declarative text must be non-empty plain text, not code/template markup. */
function plainTextIssue(value: unknown): string | undefined {
  if (!nonEmptyString(value)) return "must be a non-empty string"
  if (EXECUTABLE_MARKERS.some((pattern) => pattern.test(value))) {
    return "must be plain declarative text, not executable or template markup"
  }
  return undefined
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

const VALUE_TYPES: readonly ValueType[] = ["boolean", "string", "number", "enum"]
const SOURCES = ["external", "llm"] as const
const RULE_OPS = ["present", "eq", "neq", "in", "matches", "gte", "lte"] as const
const SCALE_TYPES = ["integer", "number", "ordinal"] as const

function rejectUnknownFields(
  c: Collector,
  record: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  code: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) c.add(code, `${path}.${key}`, `unexpected field: ${key}`)
  }
}

function isCanonicalDigest(value: unknown): value is string {
  return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value)
}

// ---------------------------------------------------------------------------
// Tokens and resolution policies
// ---------------------------------------------------------------------------

function normalizePolicy(policy: ResolutionPolicy): ResolutionPolicy {
  return {
    id: policy.id,
    version: policy.version,
    samplesPerJudge: policy.samplesPerJudge,
    minValid: policy.minValid,
    agreement: policy.agreement.map((condition) =>
      condition === "unanimous"
        ? ({ stat: "agreement", op: "gte", value: 1 } as ToleranceCondition)
        : { stat: condition.stat, op: condition.op, value: condition.value },
    ),
  }
}

function collectPolicyIssues(c: Collector, policy: unknown, tokenType: ValueType | undefined, path: string): void {
  if (!isPlainObject(policy)) {
    c.add("I10", path, "resolution policy must be an object")
    return
  }
  rejectUnknownFields(c, policy, ["id", "version", "samplesPerJudge", "minValid", "agreement"], path, "I10")
  if (!nonEmptyString(policy.id)) c.add("I10", `${path}.id`, "policy id is required")
  if (!nonEmptyString(policy.version)) c.add("I10", `${path}.version`, "policy version is required")
  if (!Number.isInteger(policy.samplesPerJudge) || (policy.samplesPerJudge as number) < 1) {
    c.add("I10", `${path}.samplesPerJudge`, "samplesPerJudge must be an integer >= 1")
  }
  if (!Number.isInteger(policy.minValid) || (policy.minValid as number) < 1) {
    c.add("I10", `${path}.minValid`, "minValid must be an integer >= 1")
  }
  if (!Array.isArray(policy.agreement) || policy.agreement.length === 0) {
    c.add("I10", `${path}.agreement`, "agreement must declare at least one closed condition")
    return
  }
  const allowed: readonly string[] =
    tokenType === undefined || tokenType === "number" ? TOKEN_NUMERIC_STATS : TOKEN_CATEGORICAL_STATS
  policy.agreement.forEach((raw: unknown, index: number) => {
    const at = `${path}.agreement[${index}]`
    let condition: unknown = raw
    if (raw === "unanimous") condition = { stat: "agreement", op: "gte", value: 1 }
    if (!isPlainObject(condition)) {
      c.add("I10", at, "agreement condition must be an object or the literal \"unanimous\"")
      return
    }
    rejectUnknownFields(c, condition, ["stat", "op", "value"], at, "I10")
    if (typeof condition.stat !== "string" || !allowed.includes(condition.stat)) {
      c.add("I10", `${at}.stat`, `stat must be one of ${allowed.join(", ")} for a ${tokenType ?? "standalone"} policy`)
    }
    if (typeof condition.op !== "string" || !COMPARISON_OPS.includes(condition.op as ComparisonOp)) {
      c.add("I10", `${at}.op`, `op must be one of ${COMPARISON_OPS.join(", ")}`)
    }
    if (!finiteNumber(condition.value)) {
      c.add("I10", `${at}.value`, "resolution condition value must be a finite number")
    } else if (condition.stat === "agreement" && (condition.value < 0 || condition.value > 1)) {
      c.add("I10", `${at}.value`, "agreement thresholds must lie in [0, 1]")
    }
  })
}

/** Internal collector used by defineSchema. */
export function collectTokenIssues(tokens: unknown): Issue[] {
  const c = new Collector()
  if (!Array.isArray(tokens)) {
    c.add("I1", "tokens", "tokens must be an array")
    return c.issues
  }
  const ids = new Set<string>()
  tokens.forEach((raw: unknown, index: number) => {
    const path = `tokens[${index}]`
    if (!isPlainObject(raw)) {
      c.add("I1", path, "token definition must be an object")
      return
    }
    rejectUnknownFields(
      c,
      raw,
      ["id", "type", "source", "enumValues", "question", "evidence", "resolution", "unit"],
      path,
      "I1",
    )
    if (typeof raw.id !== "string" || !/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(raw.id)) {
      c.add("I1", `${path}.id`, "token id must match /^[A-Za-z_][A-Za-z0-9_.-]*$/")
    } else if (ids.has(raw.id)) {
      c.add("I1", `${path}.id`, `duplicate token id: ${raw.id}`)
    } else {
      ids.add(raw.id)
    }
    const type = typeof raw.type === "string" && VALUE_TYPES.includes(raw.type as ValueType) ? (raw.type as ValueType) : undefined
    if (type === undefined) c.add("I1", `${path}.type`, `type must be one of ${VALUE_TYPES.join(", ")}`)
    const source = raw.source ?? "external"
    if (typeof source !== "string" || !SOURCES.includes(source as (typeof SOURCES)[number])) {
      c.add("I1", `${path}.source`, "source must be external or llm")
      return
    }
    if (type === "enum") {
      if (!Array.isArray(raw.enumValues) || raw.enumValues.length === 0) {
        c.add("I9", `${path}.enumValues`, "enum tokens require a non-empty enumValues array")
      } else {
        const seen = new Set<string>()
        raw.enumValues.forEach((value: unknown, valueIndex: number) => {
          if (!nonEmptyString(value)) c.add("I9", `${path}.enumValues[${valueIndex}]`, "enum value must be a non-empty string")
          else if (seen.has(value)) c.add("I9", `${path}.enumValues[${valueIndex}]`, `duplicate enum value: ${value}`)
          else seen.add(value)
        })
      }
    } else if (raw.enumValues !== undefined) {
      c.add("I9", `${path}.enumValues`, "enumValues is only valid for enum tokens")
    }
    if (source === "external") {
      for (const field of ["question", "evidence", "resolution", "unit"]) {
        if (raw[field] !== undefined) c.add("I1", `${path}.${field}`, `${field} is only valid for LLM tokens`)
      }
      return
    }
    const textIssue = plainTextIssue(raw.question)
    if (textIssue !== undefined) c.add("I9", `${path}.question`, `ratified operative question ${textIssue}`)
    if (!Array.isArray(raw.evidence) || raw.evidence.length === 0) {
      c.add("I9", `${path}.evidence`, "LLM token requires a non-empty evidence kind list")
    } else {
      const seen = new Set<string>()
      raw.evidence.forEach((kind: unknown, kindIndex: number) => {
        if (!nonEmptyString(kind)) c.add("I9", `${path}.evidence[${kindIndex}]`, "evidence kind must be a non-empty string")
        else if (seen.has(kind)) c.add("I9", `${path}.evidence[${kindIndex}]`, `duplicate evidence kind: ${kind}`)
        else seen.add(kind)
      })
    }
    if (raw.unit !== undefined && !nonEmptyString(raw.unit)) c.add("I9", `${path}.unit`, "unit must be a non-empty string when present")
    collectPolicyIssues(c, raw.resolution, type, `${path}.resolution`)
  })
  return c.issues
}

export function validateTokens(tokens: readonly TokenDef[]): ValidationResult {
  const issues = collectTokenIssues(tokens)
  return issues.length === 0 ? VALID : issues
}

export function validateToken(token: TokenDef): ValidationResult {
  const issues = collectTokenIssues([token])
  return issues.length === 0 ? VALID : issues
}

/**
 * Validate a ResolutionPolicy on its own. Without a token type, numeric precision statistics
 * and agreement are allowed; pass `tokenType` to enforce the categorical-only restriction.
 */
export function validateResolutionPolicy(policy: ResolutionPolicy, tokenType?: ValueType): ValidationResult {
  const c = new Collector()
  collectPolicyIssues(c, policy, tokenType, "policy")
  return c.issues.length === 0 ? VALID : c.issues
}

/** Internal normalizer used by defineSchema after validation. */
export function normalizeTokens(tokens: readonly TokenDef[]): TokenDef[] {
  return tokens.map((token): TokenDef => {
    const common = {
      id: token.id,
      type: token.type,
      ...(token.enumValues !== undefined ? { enumValues: [...token.enumValues] } : {}),
    }
    if (token.source === "llm") {
      const llm: LlmTokenDef = {
        ...common,
        source: "llm",
        question: token.question,
        evidence: [...token.evidence],
        resolution: normalizePolicy(token.resolution),
        ...(token.unit !== undefined ? { unit: token.unit } : {}),
      }
      return llm
    }
    const external: ExternalTokenDef = { ...common, source: "external" }
    return external
  })
}

// ---------------------------------------------------------------------------
// Gate rules
// ---------------------------------------------------------------------------

function scalarMatches(token: TokenDef, value: unknown): boolean {
  switch (token.type) {
    case "boolean":
      return typeof value === "boolean"
    case "number":
      return finiteNumber(value)
    case "string":
      return typeof value === "string"
    case "enum":
      return typeof value === "string" && (token.enumValues ?? []).includes(value)
  }
}

function collectConditionIssues(
  c: Collector,
  raw: unknown,
  schema: Schema,
  allowedTokens: ReadonlySet<string>,
  path: string,
): void {
  if (!isPlainObject(raw)) {
    c.add("I3", path, "condition must be an object")
    return
  }
  rejectUnknownFields(c, raw, ["fact", "op", "value"], path, "I3")
  if (typeof raw.fact !== "string") {
    c.add("I3", `${path}.fact`, "condition requires a token id in fact")
    return
  }
  if (!Object.hasOwn(schema.tokens, raw.fact)) {
    c.add("I3", `${path}.fact`, `unknown token: ${raw.fact}`)
    return
  }
  if (!allowedTokens.has(raw.fact)) {
    c.add("I3", `${path}.fact`, `token ${raw.fact} must appear in requires or optional`)
  }
  const token = schema.tokens[raw.fact] as TokenDef
  if (typeof raw.op !== "string" || !RULE_OPS.includes(raw.op as (typeof RULE_OPS)[number])) {
    c.add("I7", `${path}.op`, `op must be one of ${RULE_OPS.join(", ")}`)
    return
  }
  const op = raw.op as Condition["op"]
  if (op === "present") {
    if (raw.value !== undefined) c.add("I7", `${path}.value`, "present does not accept a comparison value")
    return
  }
  if (op === "eq" || op === "neq") {
    if (!scalarMatches(token, raw.value)) c.add("I7", `${path}.value`, `value does not match token ${token.id} (${token.type})`)
  } else if (op === "in") {
    if (!Array.isArray(raw.value) || raw.value.length === 0) {
      c.add("I7", `${path}.value`, "in requires a non-empty array of values")
    } else {
      raw.value.forEach((value: unknown, index: number) => {
        if (!scalarMatches(token, value)) c.add("I7", `${path}.value[${index}]`, `value does not match token ${token.id} (${token.type})`)
      })
    }
  } else if (op === "matches") {
    if (token.type !== "string") c.add("I7", `${path}.op`, "matches requires a string token")
    if (typeof raw.value !== "string") {
      c.add("I7", `${path}.value`, "matches requires a string regular expression")
    } else {
      try {
        new RegExp(raw.value)
      } catch {
        c.add("I7", `${path}.value`, "invalid regular expression")
      }
    }
  } else if (op === "gte" || op === "lte") {
    if (token.type !== "number") c.add("I7", `${path}.op`, `${op} requires a number token`)
    if (!finiteNumber(raw.value)) c.add("I7", `${path}.value`, `${op} requires a finite numeric value`)
  }
}

/** Internal collector for a single rule. */
export function collectRuleIssues(schema: Schema, raw: unknown, path = "rule"): Issue[] {
  const c = new Collector()
  if (!isPlainObject(raw)) {
    c.add("I2", path, "rule must be an object")
    return c.issues
  }
  rejectUnknownFields(
    c,
    raw,
    ["id", "version", "intent", "requires", "optional", "all", "any", "none"],
    path,
    "I2",
  )
  if (!nonEmptyString(raw.id)) c.add("I2", `${path}.id`, "rule id is required")
  if (!nonEmptyString(raw.version)) c.add("I2", `${path}.version`, "rule version is required")
  const textIssue = plainTextIssue(raw.intent)
  if (textIssue !== undefined) c.add("I8", `${path}.intent`, `intent ${textIssue}`)
  const requires = Array.isArray(raw.requires) ? raw.requires : undefined
  const optional = raw.optional === undefined ? [] : Array.isArray(raw.optional) ? raw.optional : undefined
  if (requires === undefined) c.add("I3", `${path}.requires`, "requires must be an array")
  if (optional === undefined) c.add("I4", `${path}.optional`, "optional must be an array when present")
  const req = requires ?? []
  const opt = optional ?? []
  const seenReq = new Set<string>()
  for (const [index, tokenId] of req.entries()) {
    if (typeof tokenId !== "string") c.add("I3", `${path}.requires[${index}]`, "token id must be a string")
    else if (seenReq.has(tokenId)) c.add("I3", `${path}.requires[${index}]`, `duplicate required token: ${tokenId}`)
    else if (!Object.hasOwn(schema.tokens, tokenId)) c.add("I3", `${path}.requires[${index}]`, `unknown token: ${tokenId}`)
    else seenReq.add(tokenId)
  }
  const seenOpt = new Set<string>()
  for (const [index, tokenId] of opt.entries()) {
    if (typeof tokenId !== "string") c.add("I4", `${path}.optional[${index}]`, "token id must be a string")
    else if (seenOpt.has(tokenId)) c.add("I4", `${path}.optional[${index}]`, `duplicate optional token: ${tokenId}`)
    else if (!Object.hasOwn(schema.tokens, tokenId)) c.add("I3", `${path}.optional[${index}]`, `unknown token: ${tokenId}`)
    else seenOpt.add(tokenId)
    if (typeof tokenId === "string" && seenReq.has(tokenId)) {
      c.add("I4", `${path}.optional[${index}]`, `token ${tokenId} cannot be both required and optional`)
    }
  }
  const allowed = new Set([...req, ...opt].filter((id): id is string => typeof id === "string"))
  const arrays: [string, unknown, boolean][] = [
    ["all", raw.all, false],
    ["none", raw.none, false],
    ["any", raw.any, true],
  ]
  let conditionCount = 0
  for (const [name, value, branches] of arrays) {
    if (!Array.isArray(value)) {
      c.add(name === "any" ? "I6" : "I5", `${path}.${name}`, `${name} must be an array`)
      continue
    }
    if (branches) {
      value.forEach((branch: unknown, branchIndex: number) => {
        if (!Array.isArray(branch) || branch.length === 0) {
          c.add("I6", `${path}.any[${branchIndex}]`, "each any branch must be a non-empty array")
          return
        }
        conditionCount += branch.length
        branch.forEach((condition: unknown, conditionIndex: number) =>
          collectConditionIssues(c, condition, schema, allowed, `${path}.any[${branchIndex}][${conditionIndex}]`),
        )
      })
    } else {
      conditionCount += value.length
      value.forEach((condition: unknown, conditionIndex: number) =>
        collectConditionIssues(c, condition, schema, allowed, `${path}.${name}[${conditionIndex}]`),
      )
    }
  }
  if (conditionCount === 0) c.add("I5", path, "rule must declare at least one condition in all/any/none")
  return c.issues
}

export function validateRule(schema: Schema, rule: Rule): ValidationResult {
  const issues = collectRuleIssues(schema, rule)
  return issues.length === 0 ? VALID : issues
}

/** Internal normalizer for a validated rule. */
export function normalizeRule(rule: Rule): Required<Rule> {
  const cloneCondition = (condition: Condition): Condition => {
    if (condition.op === "present") return { fact: condition.fact, op: "present" }
    if (condition.op === "in") return { fact: condition.fact, op: "in", value: [...condition.value] }
    return { ...condition }
  }
  return {
    id: rule.id,
    version: rule.version,
    intent: rule.intent,
    requires: [...rule.requires],
    optional: [...(rule.optional ?? [])],
    all: rule.all.map(cloneCondition),
    any: rule.any.map((branch) => branch.map(cloneCondition)),
    none: rule.none.map(cloneCondition),
  }
}

// ---------------------------------------------------------------------------
// Standards and tolerance policies
// ---------------------------------------------------------------------------

function collectNumericConditionIssues(
  c: Collector,
  raw: unknown,
  path: string,
  allowedStats: readonly string[],
): void {
  if (!isPlainObject(raw)) {
    c.add("A4", path, "tolerance condition must be an object")
    return
  }
  rejectUnknownFields(c, raw, ["stat", "op", "value"], path, "A4")
  if (typeof raw.stat !== "string" || !allowedStats.includes(raw.stat)) {
    c.add("A4", `${path}.stat`, `stat must be one of ${allowedStats.join(", ")}`)
  }
  if (typeof raw.op !== "string" || !COMPARISON_OPS.includes(raw.op as ComparisonOp)) {
    c.add("A4", `${path}.op`, `op must be one of ${COMPARISON_OPS.join(", ")}`)
  }
  if (!finiteNumber(raw.value)) {
    c.add("A4", `${path}.value`, "tolerance condition value must be a finite number")
  } else if (raw.stat === "agreement" && (raw.value < 0 || raw.value > 1)) {
    c.add("A4", `${path}.value`, "agreement thresholds must lie in [0, 1]")
  }
}

/** Internal collector for a TolerancePolicy. */
export function collectToleranceIssues(raw: unknown, path = "tolerance"): Issue[] {
  const c = new Collector()
  if (!isPlainObject(raw)) {
    c.add("A4", path, "tolerance policy must be an object")
    return c.issues
  }
  rejectUnknownFields(
    c,
    raw,
    ["id", "version", "samplesPerJudge", "minValid", "minValidPerJudge", "stability", "accept", "reject"],
    path,
    "A4",
  )
  if (!nonEmptyString(raw.id)) c.add("A4", `${path}.id`, "tolerance id is required")
  if (!nonEmptyString(raw.version)) c.add("A4", `${path}.version`, "tolerance version is required")
  if (!Number.isInteger(raw.samplesPerJudge) || (raw.samplesPerJudge as number) < 1) {
    c.add("A4", `${path}.samplesPerJudge`, "samplesPerJudge must be an integer >= 1")
  }
  if (!Number.isInteger(raw.minValid) || (raw.minValid as number) < 1) {
    c.add("A4", `${path}.minValid`, "minValid must be an integer >= 1")
  }
  if (raw.minValidPerJudge !== undefined) {
    if (!Number.isInteger(raw.minValidPerJudge) || (raw.minValidPerJudge as number) < 1) {
      c.add("A4", `${path}.minValidPerJudge`, "minValidPerJudge must be an integer >= 1")
    } else if (Number.isInteger(raw.samplesPerJudge) && (raw.minValidPerJudge as number) > (raw.samplesPerJudge as number)) {
      c.add("A4", `${path}.minValidPerJudge`, "minValidPerJudge cannot exceed samplesPerJudge")
    }
  }
  for (const group of ["stability", "accept", "reject"] as const) {
    const conditions = raw[group]
    if (!Array.isArray(conditions)) {
      c.add("A4", `${path}.${group}`, `${group} must be an array of closed conditions`)
      continue
    }
    if (group !== "stability" && conditions.length === 0) {
      c.add("A4", `${path}.${group}`, `${group} must declare at least one condition`)
    }
    conditions.forEach((condition: unknown, index: number) =>
      collectNumericConditionIssues(c, condition, `${path}.${group}[${index}]`, APPRAISAL_STATS),
    )
  }
  return c.issues
}

export function validateTolerance(policy: TolerancePolicy): ValidationResult {
  const issues = collectToleranceIssues(policy)
  return issues.length === 0 ? VALID : issues
}

/** Internal collector for a Standard. */
export function collectStandardIssues(raw: unknown, path = "standard"): Issue[] {
  const c = new Collector()
  if (!isPlainObject(raw)) {
    c.add("A2", path, "standard must be an object")
    return c.issues
  }
  rejectUnknownFields(c, raw, ["id", "version", "intent", "rubric", "context", "tolerance"], path, "A2")
  if (!nonEmptyString(raw.id)) c.add("A1", `${path}.id`, "standard id is required")
  if (!nonEmptyString(raw.version)) c.add("A1", `${path}.version`, "standard version is required")
  const intentIssue = plainTextIssue(raw.intent)
  if (intentIssue !== undefined) c.add("A7", `${path}.intent`, `intent ${intentIssue}`)
  if (!Array.isArray(raw.context)) {
    c.add("A3", `${path}.context`, "context must be an array of required context kinds")
  } else {
    const seen = new Set<string>()
    raw.context.forEach((kind: unknown, index: number) => {
      if (!nonEmptyString(kind)) c.add("A3", `${path}.context[${index}]`, "context kind must be a non-empty string")
      else if (seen.has(kind)) c.add("A3", `${path}.context[${index}]`, `duplicate context kind: ${kind}`)
      else seen.add(kind)
    })
  }
  if (!isPlainObject(raw.rubric)) {
    c.add("A2", `${path}.rubric`, "rubric is required")
  } else {
    const rubric = raw.rubric
    rejectUnknownFields(c, rubric, ["dimension", "scale", "anchors", "evidence"], `${path}.rubric`, "A2")
    if (!nonEmptyString(rubric.dimension)) c.add("A2", `${path}.rubric.dimension`, "rubric requires one dimension name")
    if (!isPlainObject(rubric.scale)) {
      c.add("A2", `${path}.rubric.scale`, "rubric scale is required")
    } else {
      const scale = rubric.scale
      rejectUnknownFields(c, scale, ["type", "min", "max"], `${path}.rubric.scale`, "A2")
      if (typeof scale.type !== "string" || !SCALE_TYPES.includes(scale.type as (typeof SCALE_TYPES)[number])) {
        c.add("A2", `${path}.rubric.scale.type`, `scale type must be one of ${SCALE_TYPES.join(", ")}`)
      }
      if (!finiteNumber(scale.min) || !finiteNumber(scale.max) || scale.min >= scale.max) {
        c.add("A2", `${path}.rubric.scale`, "scale requires finite min < max")
      } else if ((scale.type === "integer" || scale.type === "ordinal") && (!Number.isInteger(scale.min) || !Number.isInteger(scale.max))) {
        c.add("A2", `${path}.rubric.scale`, "integer/ordinal scale bounds must be whole numbers")
      }
    }
    if (!isPlainObject(rubric.anchors) || Object.keys(rubric.anchors).length === 0) {
      c.add("A2", `${path}.rubric.anchors`, "rubric requires anchored grades")
    } else if (isPlainObject(rubric.scale)) {
      const min = rubric.scale.min
      const max = rubric.scale.max
      const seenValues = new Set<number>()
      for (const [key, label] of Object.entries(rubric.anchors)) {
        const at = `${path}.rubric.anchors[${JSON.stringify(key)}]`
        const numeric = Number(key)
        if (key.trim() === "" || !Number.isFinite(numeric)) {
          c.add("A2", at, "anchor key must be a numeric grade")
        } else {
          if (finiteNumber(min) && finiteNumber(max) && (numeric < min || numeric > max)) {
            c.add("A2", at, "anchor grade lies outside the scale")
          }
          if ((rubric.scale.type === "integer" || rubric.scale.type === "ordinal") && !Number.isInteger(numeric)) {
            c.add("A2", at, "anchor grade must be a whole number for this scale type")
          }
          if (seenValues.has(numeric)) c.add("A2", at, "duplicate anchor grade")
          seenValues.add(numeric)
        }
        const labelIssue = plainTextIssue(label)
        if (labelIssue !== undefined) c.add("A2", at, `anchor ${labelIssue}`)
      }
    }
    if (rubric.evidence !== "required" && rubric.evidence !== "optional") {
      c.add("A2", `${path}.rubric.evidence`, "evidence must be explicitly required or optional")
    }
  }
  const toleranceIssues = collectToleranceIssues(raw.tolerance, `${path}.tolerance`)
  c.issues.push(...toleranceIssues)
  return c.issues
}

export function validateStandard(standard: Standard): ValidationResult {
  const issues = collectStandardIssues(standard)
  return issues.length === 0 ? VALID : issues
}

/** Internal normalizer for a validated Standard. */
export function normalizeStandard(standard: Standard): Standard {
  return {
    id: standard.id,
    version: standard.version,
    intent: standard.intent,
    rubric: {
      dimension: standard.rubric.dimension,
      scale: { type: standard.rubric.scale.type, min: standard.rubric.scale.min, max: standard.rubric.scale.max },
      anchors: { ...standard.rubric.anchors },
      evidence: standard.rubric.evidence,
    },
    context: [...standard.context],
    tolerance: {
      id: standard.tolerance.id,
      version: standard.tolerance.version,
      samplesPerJudge: standard.tolerance.samplesPerJudge,
      minValid: standard.tolerance.minValid,
      ...(standard.tolerance.minValidPerJudge !== undefined
        ? { minValidPerJudge: standard.tolerance.minValidPerJudge }
        : {}),
      stability: standard.tolerance.stability.map((condition) => ({ ...condition })),
      accept: standard.tolerance.accept.map((condition) => ({ ...condition })),
      reject: standard.tolerance.reject.map((condition) => ({ ...condition })),
    },
  }
}

// ---------------------------------------------------------------------------
// Judge profiles and plans
// ---------------------------------------------------------------------------

/** Internal collector for a JudgeProfile. */
export function collectJudgeProfileIssues(raw: unknown, path: string): Issue[] {
  const c = new Collector()
  if (!isPlainObject(raw)) {
    c.add("A5", path, "judge profile must be an object")
    return c.issues
  }
  if (raw.kind !== "model" && raw.kind !== "human") {
    c.add("A5", `${path}.kind`, "profile kind must be model or human")
    return c.issues
  }
  if (raw.kind === "model") {
    rejectUnknownFields(
      c,
      raw,
      ["id", "version", "kind", "model", "modelVersion", "promptId", "promptDigest", "params", "outputSchema", "parser"],
      path,
      "A5",
    )
  } else {
    rejectUnknownFields(c, raw, ["id", "version", "kind", "qualification"], path, "A5")
  }
  if (!nonEmptyString(raw.id)) c.add("A5", `${path}.id`, "profile id is required")
  if (!nonEmptyString(raw.version)) c.add("A5", `${path}.version`, "profile version is required")
  if (raw.kind === "model") {
    for (const field of ["model", "modelVersion"] as const) {
      if (!nonEmptyString(raw[field])) c.add("A5", `${path}.${field}`, `model profile requires ${field}`)
    }
    if (!nonEmptyString(raw.promptId)) {
      c.add("A5", `${path}.promptId`, "model profile requires promptId")
    } else {
      const prompt = findPromptDefinition(raw.promptId)
      if (prompt === undefined) {
        c.add("A5", `${path}.promptId`, `promptId is not registered: ${raw.promptId}`)
      } else if (raw.promptDigest !== prompt.digest) {
        c.add("A5", `${path}.promptDigest`, `promptDigest does not match registered prompt ${prompt.id}@${prompt.version}`)
      }
    }
    if (!isCanonicalDigest(raw.promptDigest)) {
      c.add("A5", `${path}.promptDigest`, "promptDigest must be a canonical sha256 digest")
    }
    const schema = raw.outputSchema
    if (!isPlainObject(schema)) {
      c.add("A5", `${path}.outputSchema`, "model profile requires outputSchema.id, version and digest")
    } else {
      rejectUnknownFields(c, schema, ["id", "version", "digest"], `${path}.outputSchema`, "A5")
      if (!nonEmptyString(schema.id)) c.add("A5", `${path}.outputSchema.id`, "outputSchema.id is required")
      if (!nonEmptyString(schema.version)) c.add("A5", `${path}.outputSchema.version`, "outputSchema.version is required")
      if (!isCanonicalDigest(schema.digest)) c.add("A5", `${path}.outputSchema.digest`, "outputSchema.digest must be a canonical sha256 digest")
      if (schema.id === GATE_TOKEN_OUTPUT_SCHEMA_ID) {
        if (schema.version !== GATE_TOKEN_OUTPUT_SCHEMA_VERSION) {
          c.add("A5", `${path}.outputSchema.version`, "unsupported Gate token output schema version")
        }
      } else if (schema.id === APPRAISAL_OUTPUT_SCHEMA_ID) {
        if (schema.version !== APPRAISAL_OUTPUT_SCHEMA_VERSION) {
          c.add("A5", `${path}.outputSchema.version`, "unsupported Appraisal output schema version")
        }
        if (schema.digest !== APPRAISAL_OUTPUT_SCHEMA_REF.digest) {
          c.add("A5", `${path}.outputSchema.digest`, "outputSchema.digest does not match the registered Appraisal schema")
        }
      } else {
        c.add("A5", `${path}.outputSchema.id`, `outputSchema.id is not registered: ${String(schema.id)}`)
      }
    }
    const parser = raw.parser
    if (!isPlainObject(parser)) {
      c.add("A5", `${path}.parser`, "model profile requires parser.id, version and digest")
    } else {
      rejectUnknownFields(c, parser, ["id", "version", "digest"], `${path}.parser`, "A5")
      if (!nonEmptyString(parser.id)) c.add("A5", `${path}.parser.id`, "parser.id is required")
      if (!nonEmptyString(parser.version)) c.add("A5", `${path}.parser.version`, "parser.version is required")
      if (!isCanonicalDigest(parser.digest)) c.add("A5", `${path}.parser.digest`, "parser.digest must be a canonical sha256 digest")
      if (
        !STRUCTURED_PARSER_REFS.some(
          (reference) => reference.id === parser.id && reference.version === parser.version && reference.digest === parser.digest,
        )
      ) {
        c.add("A5", `${path}.parser`, "parser pin does not match a registered parser implementation")
      }
    }
    if (raw.params !== undefined) {
      if (!isPlainObject(raw.params)) {
        c.add("A5", `${path}.params`, "params must be an object when present")
      } else {
        const p = raw.params
        rejectUnknownFields(c, p, ["temperature", "topP", "seed", "maxOutputTokens"], `${path}.params`, "A5")
        if (p.temperature !== undefined && (!finiteNumber(p.temperature) || p.temperature < 0)) {
          c.add("A5", `${path}.params.temperature`, "temperature must be a finite non-negative number")
        }
        if (p.topP !== undefined && (!finiteNumber(p.topP) || p.topP < 0 || p.topP > 1)) {
          c.add("A5", `${path}.params.topP`, "topP must lie in [0, 1]")
        }
        if (p.seed !== undefined && !(typeof p.seed === "string" || finiteNumber(p.seed))) {
          c.add("A5", `${path}.params.seed`, "seed must be a string or finite number")
        }
        if (p.maxOutputTokens !== undefined && (!Number.isInteger(p.maxOutputTokens) || (p.maxOutputTokens as number) < 1)) {
          c.add("A5", `${path}.params.maxOutputTokens`, "maxOutputTokens must be an integer >= 1")
        }
      }
    }
  } else if (!nonEmptyString(raw.qualification)) {
    c.add("A5", `${path}.qualification`, "human profile requires qualification")
  }
  return c.issues
}

export function validateJudgeProfile(profile: JudgeProfile): ValidationResult {
  const issues = collectJudgeProfileIssues(profile, "profile")
  return issues.length === 0 ? VALID : issues
}

/** Internal normalizer for a validated JudgeProfile. */
export function normalizeJudgeProfile(profile: JudgeProfile): JudgeProfile {
  const normalized: JudgeProfile = { id: profile.id, version: profile.version, kind: profile.kind }
  if (profile.kind === "model") {
    normalized.model = profile.model!
    normalized.modelVersion = profile.modelVersion!
    normalized.promptId = profile.promptId!
    normalized.promptDigest = profile.promptDigest!
    normalized.outputSchema = { ...profile.outputSchema! }
    normalized.parser = { ...profile.parser! }
    if (profile.params !== undefined) {
      const params: JudgeParams = {}
      if (profile.params.temperature !== undefined) params.temperature = profile.params.temperature
      if (profile.params.topP !== undefined) params.topP = profile.params.topP
      if (profile.params.seed !== undefined) params.seed = profile.params.seed
      if (profile.params.maxOutputTokens !== undefined) params.maxOutputTokens = profile.params.maxOutputTokens
      normalized.params = params
    }
  } else {
    normalized.qualification = profile.qualification!
  }
  return normalized
}

/** Internal collector for GatePlan construction. */
export function collectGatePlanIssues(schema: Schema, instruments: unknown): Issue[] {
  const c = new Collector()
  if (!isPlainObject(instruments)) {
    c.add("I11", "instruments", "instruments must be a record from LLM token id to a non-empty panel")
    return c.issues
  }
  const llmTokens = Object.values(schema.tokens).filter((token): token is LlmTokenDef => token.source === "llm")
  const expected = new Set(llmTokens.map((token) => token.id))
  for (const key of Object.keys(instruments)) {
    if (!expected.has(key)) c.add("I11", `instruments.${key}`, "plan may only bind LLM tokens declared in the schema")
  }
  for (const token of llmTokens) {
    const panel = instruments[token.id]
    const path = `instruments.${token.id}`
    if (!Array.isArray(panel) || panel.length === 0) {
      c.add("I11", path, "a non-empty panel of authorized, pinned judge profiles is required")
      continue
    }
    const ids = new Set<string>()
    panel.forEach((profile: unknown, index: number) => {
      const at = `${path}[${index}]`
      const profileIssues = collectJudgeProfileIssues(profile, at)
      c.issues.push(...profileIssues)
      if (isPlainObject(profile) && profile.kind === "model") {
        for (const issue of instrumentBindingIssues(profile as unknown as JudgeProfile, "gate_token", token)) {
          c.add("I11", `${at}.${issue.field}`, issue.message)
        }
      }
      if (isPlainObject(profile) && typeof profile.id === "string") {
        if (ids.has(profile.id)) c.add("I11", at, `duplicate judge profile id in panel: ${profile.id}`)
        ids.add(profile.id)
      }
    })
    const capacity = token.resolution.samplesPerJudge * panel.length
    if (token.resolution.minValid > capacity) {
      c.add("I11", path, `minValid ${token.resolution.minValid} exceeds planned readings ${capacity}`)
    }
  }
  return c.issues
}

/** Internal collector for AppraisalPlan construction. */
export function collectAppraisalPlanIssues(standard: Standard, judges: unknown): Issue[] {
  const c = new Collector()
  if (!Array.isArray(judges) || judges.length === 0) {
    c.add("A6", "judges", "panel must be a non-empty array of authorized, pinned profiles")
    return c.issues
  }
  const ids = new Set<string>()
  judges.forEach((profile: unknown, index: number) => {
    const at = `judges[${index}]`
    c.issues.push(...collectJudgeProfileIssues(profile, at))
    if (isPlainObject(profile) && profile.kind === "model") {
      for (const issue of instrumentBindingIssues(profile as unknown as JudgeProfile, "appraisal")) {
        c.add("A6", `${at}.${issue.field}`, issue.message)
      }
    }
    if (isPlainObject(profile) && typeof profile.id === "string") {
      if (ids.has(profile.id)) c.add("A6", at, `duplicate judge profile id in panel: ${profile.id}`)
      ids.add(profile.id)
    }
  })
  if (!isPlainObject(standard) || !isPlainObject(standard.tolerance)) {
    c.add("A6", "standard.tolerance", "cannot verify planned capacity without a declared tolerance policy")
    return c.issues
  }
  const samplesPerJudge = standard.tolerance.samplesPerJudge
  const minValid = standard.tolerance.minValid
  if (Number.isInteger(samplesPerJudge) && samplesPerJudge >= 1 && Number.isInteger(minValid) && minValid >= 1) {
    const capacity = samplesPerJudge * judges.length
    if (minValid > capacity) {
      c.add("A6", "tolerance.minValid", `minValid ${minValid} exceeds planned readings ${capacity}`)
    }
  }
  return c.issues
}

/** Validate a compiled GatePlan, including semantic and digest integrity. */
export function validateGatePlan(plan: GatePlan): ValidationResult {
  const c = new Collector()
  if (!isPlainObject(plan) || !isPlainObject(plan.schema) || !isPlainObject(plan.instruments)) {
    return [{ code: "I11", path: "plan", message: "GatePlan is malformed" }]
  }
  rejectUnknownFields(c, plan, ["schema", "schemaDigest", "instruments", "digest"], "plan", "I11")
  const schema = plan.schema
  rejectUnknownFields(c, schema, ["tokens", "digest"], "plan.schema", "I11")
  const tokensValid = isPlainObject(schema.tokens)
  if (!tokensValid) {
    c.add("I11", "plan.schema.tokens", "schema tokens must be a record")
  } else {
    const rawTokens = Object.values(schema.tokens)
    const tokenIssues = collectTokenIssues(rawTokens)
    for (const issue of tokenIssues) c.add(issue.code, `plan.schema.${issue.path}`, issue.message)
    if (tokenIssues.length === 0) {
      try {
        const normalized = normalizeTokens(rawTokens as TokenDef[]).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        const expectedSchemaDigest = canonicalDigest({ tokens: normalized })
        if (schema.digest !== expectedSchemaDigest) {
          c.add("I11", "plan.schema.digest", "schema digest does not match its normalized tokens")
        }
      } catch {
        c.add("I11", "plan.schema", "schema is not canonically serializable")
      }
    }
  }
  const planIssues = collectGatePlanIssues(plan.schema, plan.instruments)
  c.issues.push(...planIssues)
  if (plan.schemaDigest !== schema.digest) c.add("I11", "schemaDigest", "plan schemaDigest does not match schema")
  if (tokensValid && c.issues.length === 0) {
    try {
      const expectedInstruments: Record<string, JudgeProfile[]> = {}
      for (const [tokenId, panel] of Object.entries(plan.instruments)) {
        setOwn(expectedInstruments, tokenId, panel.map(normalizeJudgeProfile))
      }
      const expected = canonicalDigest({ schemaDigest: schema.digest, instruments: expectedInstruments })
      if (plan.digest !== expected) c.add("I11", "digest", "plan digest does not match its normalized content")
    } catch {
      c.add("I11", "plan", "plan is not canonically serializable")
    }
  } else {
    try {
      const expected = canonicalDigest({ schemaDigest: schema.digest, instruments: plan.instruments })
      if (plan.digest !== expected) c.add("I11", "digest", "plan digest does not match its content")
    } catch {
      c.add("I11", "plan", "plan is not canonically serializable")
    }
  }
  return c.issues.length === 0 ? VALID : c.issues
}

/** Validate a compiled AppraisalPlan, including semantic and digest integrity. */
export function validateAppraisalPlan(plan: AppraisalPlan): ValidationResult {
  if (!isPlainObject(plan) || !isPlainObject(plan.standard) || !Array.isArray(plan.judges)) {
    return [{ code: "A6", path: "plan", message: "AppraisalPlan is malformed" }]
  }
  const c = new Collector()
  rejectUnknownFields(c, plan, ["standard", "standardDigest", "judges", "digest"], "plan", "A6")
  const standardIssues = collectStandardIssues(plan.standard)
  c.issues.push(...standardIssues)
  const profileIssues = collectAppraisalPlanIssues(plan.standard, plan.judges)
  c.issues.push(...profileIssues)
  if (c.issues.length === 0) {
    try {
      const normalizedStandard = normalizeStandard(plan.standard)
      const standardDigest = canonicalDigest(normalizedStandard)
      if (plan.standardDigest !== standardDigest) {
        c.add("A6", "standardDigest", "standardDigest does not match the normalized standard")
      }
      const normalizedJudges = (plan.judges as JudgeProfile[]).map(normalizeJudgeProfile)
      const expected = canonicalDigest({ standardDigest, judges: normalizedJudges })
      if (plan.digest !== expected) c.add("A6", "digest", "plan digest does not match its normalized content")
    } catch {
      c.add("A6", "plan", "plan is not canonically serializable")
    }
  }
  return c.issues.length === 0 ? VALID : c.issues
}

// ---------------------------------------------------------------------------
// Rulebook
// ---------------------------------------------------------------------------

/** Internal collector for rulebook construction. */
export function collectRulebookIssues(schema: Schema, gates: unknown, standards: unknown = []): Issue[] {
  const c = new Collector()
  if (!Array.isArray(gates)) {
    c.add("I2", "gates", "gates must be an array")
  } else {
    const ids = new Set<string>()
    gates.forEach((raw: unknown, index: number) => {
      const issues = collectRuleIssues(schema, raw, `gates[${index}]`)
      c.issues.push(...issues)
      if (isPlainObject(raw) && typeof raw.id === "string") {
        if (ids.has(raw.id)) c.add("I2", `gates[${index}].id`, `duplicate rule id: ${raw.id}`)
        ids.add(raw.id)
      }
    })
  }
  if (!Array.isArray(standards)) {
    c.add("A1", "standards", "standards must be an array")
  } else {
    const ids = new Set<string>()
    standards.forEach((raw: unknown, index: number) => {
      const issues = collectStandardIssues(raw, `standards[${index}]`)
      c.issues.push(...issues)
      if (isPlainObject(raw) && typeof raw.id === "string") {
        if (ids.has(raw.id)) c.add("A1", `standards[${index}].id`, `duplicate standard id: ${raw.id}`)
        ids.add(raw.id)
      }
    })
  }
  return c.issues
}

export function validateRulebook(schema: Schema, gates: readonly Rule[], standards: readonly Standard[] = []): ValidationResult {
  const issues = collectRulebookIssues(schema, gates, standards)
  return issues.length === 0 ? VALID : issues
}

/** Validate only a rulebook's Gate rules (useful when standards are authored separately). */
export function validateGateRules(schema: Schema, gates: readonly Rule[]): ValidationResult {
  const issues = collectRulebookIssues(schema, gates, [])
  return issues.length === 0 ? VALID : issues
}

// Keep canonicalize referenced for future canonical label checks and avoid dead-import elision assumptions.
void canonicalize
