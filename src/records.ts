import { canonicalClone, canonicalDigest, canonicalize, deepFreeze, isPlainObject, setOwn } from "./canonical.js"
import { CanonProofError, CanonProofValidationError, type Issue } from "./errors.js"
import { collectRuleIssues, normalizeRule, validateAppraisalPlan, validateGatePlan } from "./validate.js"
import type { GateResult, TokenResolution } from "./gate/resolution.js"
import { missingEvidenceResolution, resolutionDigest, resolveToken } from "./gate/resolution.js"
import { ruleDependencyTokens, type NormalizedRule, type Rule } from "./gate/rule.js"
import type { Case, Fact } from "./gate/case.js"
import { verify } from "./gate/verify.js"
import type { GatePlan } from "./gate/plan.js"
import type { LlmTokenDef, TokenDef } from "./gate/schema.js"
import type { AppraisalPlan } from "./appraisal/tolerance.js"
import type { AppraisalReport } from "./appraisal/report.js"
import { appraise, missingContextReport } from "./appraisal/appraise.js"
import { createDossier, dossierResolver, type Dossier } from "./appraisal/dossier.js"
import { createEvidenceBundle, findEvidencePart, validateEvidenceRefs, type EvidenceBundle } from "./instruments/evidence.js"
import { appraisalCriterion, gateTokenInstrument } from "./instruments/judge.js"
import { profileForSample } from "./instruments/sampling.js"
import type { Attempt } from "./instruments/reading.js"
import { parseAppraisalOutput, parseGateTokenOutput } from "./instruments/reading.js"
import type { JudgeProfile } from "./instruments/judge.js"

const OUTPUT_PARSE_FAILURES = new Set(["malformed_output", "schema_violation", "evidence_missing", "ungrounded_citation"])

export interface GateRecord {
  readonly format: "canonproof.gate-record"
  readonly formatVersion: "1"
  readonly rule: NormalizedRule
  readonly plan: GatePlan
  readonly result: GateResult
  /** SHA-256 over every other field of this record. */
  readonly digest: string
}

export interface AppraisalRecord {
  readonly format: "canonproof.appraisal-record"
  readonly formatVersion: "1"
  readonly plan: AppraisalPlan
  readonly dossier: Dossier
  readonly report: AppraisalReport
  /** SHA-256 over every other field of this record. */
  readonly digest: string
}

const VALID = Object.freeze({ valid: true as const })

function issue(code: string, path: string, message: string): Issue {
  return { code, path, message }
}

function failed(issues: readonly Issue[]): Issue[] {
  return [...issues]
}

function isDigest(value: unknown): value is string {
  return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value)
}

function keysIssue(record: Record<string, unknown>, allowed: readonly string[], path: string): Issue | undefined {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) return issue("MALFORMED_RECORD", `${path}.${key}`, `Unexpected record field: ${key}`)
  }
  return undefined
}

function errorIssue(error: unknown, path: string): Issue {
  const code = error instanceof CanonProofError ? error.code : "MALFORMED_RECORD"
  return issue(code, path, error instanceof Error ? error.message : String(error))
}

function sameCanonical(left: unknown, right: unknown): boolean {
  return canonicalDigest(left) === canonicalDigest(right)
}

function factMatchesToken(token: TokenDef, value: unknown): boolean {
  switch (token.type) {
    case "boolean":
      return typeof value === "boolean"
    case "number":
      return typeof value === "number" && Number.isFinite(value)
    case "string":
      return typeof value === "string"
    case "enum":
      return typeof value === "string" && (token.enumValues ?? []).includes(value)
  }
}

function validateExternalFact(token: TokenDef, raw: unknown, path: string): Issue[] {
  const issues: Issue[] = []
  if (!isPlainObject(raw)) return [issue("MALFORMED_RECORD", path, "Fact must be a plain object")]
  const extra = keysIssue(raw, ["value", "status", "provenance"], path)
  if (extra !== undefined) issues.push(extra)
  if (!["observed", "derived", "missing", "unresolved"].includes(raw.status as string)) {
    issues.push(issue("MALFORMED_RECORD", `${path}.status`, "Fact status is not declared"))
  }
  if (raw.provenance !== undefined && (typeof raw.provenance !== "string" || raw.provenance === "")) {
    issues.push(issue("MALFORMED_RECORD", `${path}.provenance`, "Fact provenance must be a non-empty string when present"))
  }
  if (raw.status === "observed" || raw.status === "derived") {
    if (raw.value !== undefined && !factMatchesToken(token, raw.value)) {
      issues.push(issue("MALFORMED_RECORD", `${path}.value`, `Fact value does not match token ${token.id} (${token.type})`))
    }
  } else if (raw.value !== undefined) {
    issues.push(issue("MALFORMED_RECORD", `${path}.value`, "Missing/unresolved facts cannot carry a value"))
  }
  return issues
}

/**
 * Verify a Gate result from first principles against the ratified rule and compiled plan.
 * Recomputes evidence, resolution, materialized facts and the verdict; checks every citation
 * and every recorded request digest. Pure and self-contained when given the result's rule/plan.
 */
export function verifyGateResult(rule: Rule, plan: GatePlan, result: GateResult): Issue[] {
  const issues: Issue[] = []
  try {
    const planCheck = validateGatePlan(plan)
    if (Array.isArray(planCheck)) {
      return planCheck.map((entry) => issue(entry.code, `plan.${entry.path}`, entry.message))
    }
    const ruleIssues = collectRuleIssues(plan.schema, rule)
    if (ruleIssues.length > 0) {
      return ruleIssues.map((entry) => issue(entry.code, `rule.${entry.path}`, entry.message))
    }
    if (!isPlainObject(result)) return [issue("MALFORMED_RECORD", "result", "GateResult must be a plain object")]
    const rawResult = result as unknown as Record<string, unknown>
    const resultKeys = keysIssue(
      rawResult,
      ["ruleDigest", "schemaDigest", "planDigest", "verdict", "case", "resolutions"],
      "result",
    )
    if (resultKeys !== undefined) issues.push(resultKeys)
    const normalizedRule = normalizeRule(rule)
    const expectedRuleDigest = canonicalDigest(normalizedRule)
    const rawCase = rawResult.case
    if (!isPlainObject(rawCase)) issues.push(issue("MALFORMED_RECORD", "result.case", "Case must be a plain object"))
    if (!Array.isArray(rawResult.resolutions)) {
      issues.push(issue("MALFORMED_RECORD", "result.resolutions", "Resolutions must be an array"))
    }
    if (issues.length > 0) return issues

    const caseObject = rawCase as Record<string, unknown>
    const caseKeys = keysIssue(caseObject, ["id", "facts", "evidence"], "result.case")
    if (caseKeys !== undefined) issues.push(caseKeys)
    if (typeof caseObject.id !== "string" || caseObject.id.trim() === "") {
      issues.push(issue("MALFORMED_RECORD", "result.case.id", "Case id must be a non-empty string"))
    }
    if (!isPlainObject(caseObject.facts)) {
      issues.push(issue("MALFORMED_RECORD", "result.case.facts", "Case facts must be a plain record"))
    }
    if (issues.length > 0) return issues

    let evidence: EvidenceBundle | undefined
    if (caseObject.evidence !== undefined) {
      if (!isPlainObject(caseObject.evidence) || !Array.isArray(caseObject.evidence.parts)) {
        issues.push(issue("MALFORMED_RECORD", "result.case.evidence", "Evidence bundle is malformed"))
        return issues
      }
      const recomputedEvidence = createEvidenceBundle(caseObject.evidence.parts as never)
      if (!sameCanonical(recomputedEvidence, caseObject.evidence)) {
        issues.push(issue("MALFORMED_RECORD", "result.case.evidence", "Evidence bundle does not match its frozen parts and digest"))
        return issues
      }
      evidence = recomputedEvidence
    }
    const evidenceDigest = evidence?.digest ?? canonicalDigest({ parts: [] })
    const rawFacts = caseObject.facts as Record<string, unknown>
    const expectedFacts: Record<string, Fact> = {}
    for (const [tokenId, rawFact] of Object.entries(rawFacts)) {
      if (!Object.hasOwn(plan.schema.tokens, tokenId)) {
        issues.push(issue("MALFORMED_RECORD", `result.case.facts.${tokenId}`, "Case contains a token outside the schema"))
        continue
      }
      const token = plan.schema.tokens[tokenId] as TokenDef
      if (token.source === "llm") continue
      issues.push(...validateExternalFact(token, rawFact, `result.case.facts.${tokenId}`))
      if (issues.length === 0) setOwn(expectedFacts, tokenId, { ...(rawFact as Fact) })
    }
    if (issues.length > 0) return issues

    const dependencies = ruleDependencyTokens(normalizedRule).filter((tokenId) => plan.schema.tokens[tokenId]?.source === "llm")
    const rawResolutions = rawResult.resolutions as unknown[]
    if (rawResolutions.length !== dependencies.length) {
      issues.push(issue("MALFORMED_RECORD", "result.resolutions", "GateResult must contain exactly one resolution per dependent LLM token"))
      return issues
    }
    const recomputedResolutions: TokenResolution[] = []
    for (let index = 0; index < dependencies.length; index += 1) {
      const tokenId = dependencies[index] as string
      const token = plan.schema.tokens[tokenId] as LlmTokenDef
      const recorded = rawResolutions[index]
      const path = `result.resolutions[${index}]`
      if (!isPlainObject(recorded) || recorded.tokenId !== tokenId || !Array.isArray(recorded.attempts)) {
        issues.push(issue("MALFORMED_RECORD", path, `Resolution at index ${index} is not for dependent token ${tokenId}`))
        continue
      }
      const kinds = new Set(evidence?.parts.map((part) => part.kind) ?? [])
      const absent = token.evidence.filter((kind) => !kinds.has(kind))
      let recomputed: TokenResolution
      try {
        if (evidence === undefined || absent.length > 0) {
          recomputed = missingEvidenceResolution(plan, tokenId, evidenceDigest)
        } else {
          recomputed = resolveToken(plan, tokenId, evidenceDigest, recorded.attempts as Attempt[])
          const resolver = (partId: string) => {
            const part = findEvidencePart(evidence, partId)
            return part === undefined ? undefined : { content: part.content, kind: part.kind }
          }
          for (let attemptIndex = 0; attemptIndex < recomputed.attempts.length; attemptIndex += 1) {
            const attempt = recomputed.attempts[attemptIndex] as Attempt
            const attemptPath = `${path}.attempts[${attemptIndex}]`
            const originalProfile = plan.instruments[tokenId]?.find(
              (profile) => profile.id === attempt.judgeProfileId && profile.version === attempt.judgeProfileVersion,
            ) as JudgeProfile | undefined
            if (originalProfile === undefined) {
              issues.push(issue("MALFORMED_RECORD", attemptPath, "Attempt profile is not in the authorized panel"))
              continue
            }
            const request = {
              kind: "gate_token" as const,
              profile: profileForSample(originalProfile, attempt.sampleIndex),
              token: gateTokenInstrument(token),
              schemaDigest: plan.schema.digest,
              evidence,
              sampleIndex: attempt.sampleIndex,
            }
            if (attempt.requestDigest !== canonicalDigest(request)) {
              issues.push(issue("MALFORMED_RECORD", `${attemptPath}.requestDigest`, "Request digest does not match the policy-free instrument task"))
            }
            if (attempt.valid) {
              const grounded = validateEvidenceRefs(attempt.evidence, resolver, {
                requireAtLeastOne: attempt.value !== null,
                allowedKinds: token.evidence,
              })
              if (!grounded.ok) issues.push(issue("MALFORMED_RECORD", `${attemptPath}.evidence`, grounded.message))
              const reparsed = parseGateTokenOutput(attempt.rawOutput, token, evidence)
              if (!reparsed.ok) {
                issues.push(issue("MALFORMED_RECORD", `${attemptPath}.rawOutput`, `Raw output does not reproduce a valid reading: ${reparsed.message}`))
              } else if (!sameCanonical(reparsed.reading, { value: attempt.value, evidence: attempt.evidence })) {
                issues.push(issue("MALFORMED_RECORD", `${attemptPath}.rawOutput`, "Raw output does not reproduce the recorded value and grounded citations"))
              }
            } else if (attempt.rawOutput !== undefined) {
              if (attempt.failure === "version_drift") {
                // Drift is detected before parsing; the preserved output is bound by rawDigest but need not be valid JSON output.
              } else if (!OUTPUT_PARSE_FAILURES.has(attempt.failure)) {
                issues.push(issue("MALFORMED_RECORD", `${attemptPath}.rawOutput`, `Failure ${attempt.failure} must not carry a parseable raw output commitment`))
              } else {
                const reparsed = parseGateTokenOutput(attempt.rawOutput, token, evidence)
                if (reparsed.ok) {
                  issues.push(issue("MALFORMED_RECORD", `${attemptPath}.rawOutput`, "Raw output parses successfully but the attempt was recorded as invalid"))
                } else if (reparsed.failure !== attempt.failure) {
                  issues.push(issue("MALFORMED_RECORD", `${attemptPath}.rawOutput`, `Raw output fails with ${reparsed.failure}, not the recorded ${attempt.failure}`))
                }
              }
            }
          }
        }
      } catch (error) {
        issues.push(errorIssue(error, path))
        continue
      }
      recomputedResolutions.push(recomputed)
      if (!sameCanonical(recorded, recomputed)) {
        issues.push(issue("MALFORMED_RECORD", path, `Resolution for ${tokenId} does not match deterministic recomputation`))
      }
      const provenance = resolutionDigest(recomputed)
      setOwn(
        expectedFacts,
        tokenId,
        recomputed.status === "resolved"
          ? { status: "derived", value: recomputed.value, provenance }
          : { status: "unresolved", provenance },
      )
    }
    if (issues.length > 0) return issues

    for (const tokenId of Object.keys(plan.schema.tokens)) {
      const token = plan.schema.tokens[tokenId] as TokenDef
      if (token.source === "llm" && !dependencies.includes(tokenId) && Object.hasOwn(rawFacts, tokenId)) {
        issues.push(issue("MALFORMED_RECORD", `result.case.facts.${tokenId}`, "Inert or unrequested LLM tokens cannot be materialized in the completed Case"))
      }
    }
    if (issues.length > 0) return issues

    const expectedCase: Case =
      evidence === undefined
        ? { id: caseObject.id as string, facts: expectedFacts }
        : { id: caseObject.id as string, facts: expectedFacts, evidence }
    if (!sameCanonical(rawCase, expectedCase)) {
      issues.push(issue("MALFORMED_RECORD", "result.case", "Completed Case facts or materialization do not match recomputed resolutions"))
    }
    const expectedVerdict = verify(normalizedRule, expectedCase)
    if (!sameCanonical(rawResult.verdict, expectedVerdict)) {
      issues.push(issue("MALFORMED_RECORD", "result.verdict", "Verdict does not match deterministic recomputation over the completed Case"))
    }
    const expectedResult: GateResult = {
      ruleDigest: expectedRuleDigest,
      schemaDigest: plan.schema.digest,
      planDigest: plan.digest,
      verdict: expectedVerdict,
      case: expectedCase,
      resolutions: recomputedResolutions,
    }
    if (!sameCanonical(rawResult, expectedResult)) {
      issues.push(issue("MALFORMED_RECORD", "result", "GateResult metadata or records do not match deterministic recomputation"))
    }
  } catch (error) {
    issues.push(errorIssue(error, "result"))
  }
  return issues
}

/** Build a self-contained, digest-bound Gate archival record. Invalid results are rejected. */
export function createGateRecord(rule: Rule, plan: GatePlan, result: GateResult): GateRecord {
  const issues = verifyGateResult(rule, plan, result)
  if (issues.length > 0) {
    throw new CanonProofValidationError(`Cannot create Gate record (${issues.length} issue${issues.length === 1 ? "" : "s"})`, issues)
  }
  const body = canonicalClone({
    format: "canonproof.gate-record" as const,
    formatVersion: "1" as const,
    rule: normalizeRule(rule),
    plan,
    result,
  })
  const digest = canonicalDigest(body)
  return deepFreeze({ ...body, digest })
}

/** Verify a self-contained Gate record, including its integrity digest and semantic recomputation. */
export function verifyGateRecord(record: GateRecord): Issue[] {
  const issues: Issue[] = []
  try {
    if (!isPlainObject(record)) return [issue("MALFORMED_RECORD", "record", "GateRecord must be a plain object")]
    const raw = record as unknown as Record<string, unknown>
    const extra = keysIssue(raw, ["format", "formatVersion", "rule", "plan", "result", "digest"], "record")
    if (extra !== undefined) issues.push(extra)
    if (raw.format !== "canonproof.gate-record") issues.push(issue("MALFORMED_RECORD", "record.format", "Unsupported record format"))
    if (raw.formatVersion !== "1") issues.push(issue("MALFORMED_RECORD", "record.formatVersion", "Unsupported record format version"))
    if (!isDigest(raw.digest)) issues.push(issue("MALFORMED_RECORD", "record.digest", "Record digest must be a canonical sha256 digest"))
    if (issues.length > 0) return issues
    const body = {
      format: raw.format,
      formatVersion: raw.formatVersion,
      rule: raw.rule,
      plan: raw.plan,
      result: raw.result,
    }
    if (canonicalDigest(body) !== raw.digest) {
      issues.push(issue("MALFORMED_RECORD", "record.digest", "Record digest does not match its content"))
    }
    issues.push(...verifyGateResult(raw.rule as Rule, raw.plan as GatePlan, raw.result as GateResult).map((entry) => issue(entry.code, `record.${entry.path}`, entry.message)))
  } catch (error) {
    issues.push(errorIssue(error, "record"))
  }
  return issues
}

/**
 * Verify an Appraisal report from first principles against its plan and full frozen dossier.
 * Checks the transcript is complete, citations are grounded, requests were policy-free and
 * seeded per sample, and every reported statistic/check/status recomputes exactly.
 */
export function verifyAppraisalReport(plan: AppraisalPlan, dossier: Dossier, report: AppraisalReport): Issue[] {
  const issues: Issue[] = []
  try {
    const planCheck = validateAppraisalPlan(plan)
    if (Array.isArray(planCheck)) {
      return planCheck.map((entry) => issue(entry.code, `plan.${entry.path}`, entry.message))
    }
    if (!isPlainObject(dossier)) return [issue("MALFORMED_RECORD", "dossier", "Dossier must be a plain object")]
    const rawDossier = dossier as unknown as Record<string, unknown>
    if (!isPlainObject(rawDossier.subject) || !isPlainObject(rawDossier.context) || !Array.isArray(rawDossier.context.parts)) {
      return [issue("MALFORMED_RECORD", "dossier", "Dossier is malformed")]
    }
    let frozenDossier: Dossier
    try {
      frozenDossier = createDossier({
        id: rawDossier.id as string,
        subject: rawDossier.subject.content,
        context: rawDossier.context.parts as never,
      })
    } catch (error) {
      return [errorIssue(error, "dossier")]
    }
    if (!sameCanonical(frozenDossier, rawDossier)) {
      return [issue("MALFORMED_RECORD", "dossier", "Dossier content does not match its frozen parts and digests")]
    }
    if (!isPlainObject(report)) return [issue("MALFORMED_RECORD", "report", "AppraisalReport must be a plain object")]
    const rawReport = report as unknown as Record<string, unknown>
    const reportKeys = keysIssue(
      rawReport,
      [
        "standardId", "standardVersion", "standardDigest", "toleranceId", "toleranceVersion", "planDigest",
        "dossierDigest", "panel", "attempts", "summary", "checks", "status", "reason", "missingContext", "reportDigest",
      ],
      "report",
    )
    if (reportKeys !== undefined) issues.push(reportKeys)
    if (!isDigest(rawReport.reportDigest)) {
      issues.push(issue("MALFORMED_RECORD", "report.reportDigest", "Report digest must be a canonical sha256 digest"))
    } else {
      const { reportDigest, ...body } = rawReport
      if (canonicalDigest(body) !== reportDigest) {
        issues.push(issue("MALFORMED_RECORD", "report.reportDigest", "Report digest does not match its content"))
      }
    }
    if (!Array.isArray(rawReport.attempts)) {
      issues.push(issue("MALFORMED_RECORD", "report.attempts", "Report attempts must be an array"))
    }
    if (issues.length > 0) return issues

    const presentKinds = new Set(frozenDossier.context.parts.map((part) => part.kind))
    const missingContext = plan.standard.context.filter((kind) => !presentKinds.has(kind))
    if (missingContext.length > 0) {
      const expected = missingContextReport(plan, frozenDossier.digest, missingContext)
      if (!sameCanonical(rawReport, expected)) {
        issues.push(issue("MALFORMED_RECORD", "report", "Missing-context report does not match deterministic recomputation"))
      }
      return issues
    }

    let recomputed: AppraisalReport
    try {
      recomputed = appraise(plan, frozenDossier.digest, rawReport.attempts as Attempt[])
    } catch (error) {
      return [errorIssue(error, "report.attempts")]
    }
    const resolver = dossierResolver(frozenDossier)
    const criterion = appraisalCriterion(plan.standard)
    for (let index = 0; index < recomputed.attempts.length; index += 1) {
      const attempt = recomputed.attempts[index] as Attempt
      const path = `report.attempts[${index}]`
      const originalProfile = plan.judges.find(
        (profile) => profile.id === attempt.judgeProfileId && profile.version === attempt.judgeProfileVersion,
      )
      if (originalProfile === undefined) {
        issues.push(issue("MALFORMED_RECORD", path, "Attempt profile is not in the authorized panel"))
        continue
      }
      const request = {
        kind: "appraisal" as const,
        profile: profileForSample(originalProfile, attempt.sampleIndex),
        standard: criterion,
        dossier: frozenDossier,
        sampleIndex: attempt.sampleIndex,
      }
      if (attempt.requestDigest !== canonicalDigest(request)) {
        issues.push(issue("MALFORMED_RECORD", `${path}.requestDigest`, "Request digest does not match the policy-free instrument task"))
      }
      if (attempt.valid) {
        const grounded = validateEvidenceRefs(attempt.evidence, resolver, {
          requireAtLeastOne: plan.standard.rubric.evidence === "required",
        })
        if (!grounded.ok) issues.push(issue("MALFORMED_RECORD", `${path}.evidence`, grounded.message))
        const reparsed = parseAppraisalOutput(attempt.rawOutput, plan.standard, frozenDossier)
        if (!reparsed.ok) {
          issues.push(issue("MALFORMED_RECORD", `${path}.rawOutput`, `Raw output does not reproduce a valid reading: ${reparsed.message}`))
        } else if (!sameCanonical(reparsed.reading, { value: attempt.value, evidence: attempt.evidence })) {
          issues.push(issue("MALFORMED_RECORD", `${path}.rawOutput`, "Raw output does not reproduce the recorded value and grounded citations"))
        }
      } else if (attempt.rawOutput !== undefined) {
        if (attempt.failure === "version_drift") {
          // Drift is detected before parsing; the preserved output is bound by rawDigest but need not be valid JSON output.
        } else if (!OUTPUT_PARSE_FAILURES.has(attempt.failure)) {
          issues.push(issue("MALFORMED_RECORD", `${path}.rawOutput`, `Failure ${attempt.failure} must not carry a raw output commitment`))
        } else {
          const reparsed = parseAppraisalOutput(attempt.rawOutput, plan.standard, frozenDossier)
          if (reparsed.ok) {
            issues.push(issue("MALFORMED_RECORD", `${path}.rawOutput`, "Raw output parses successfully but the attempt was recorded as invalid"))
          } else if (reparsed.failure !== attempt.failure) {
            issues.push(issue("MALFORMED_RECORD", `${path}.rawOutput`, `Raw output fails with ${reparsed.failure}, not the recorded ${attempt.failure}`))
          }
        }
      }
    }
    if (!sameCanonical(rawReport, recomputed)) {
      issues.push(issue("MALFORMED_RECORD", "report", "AppraisalReport does not match deterministic recomputation from its complete transcript"))
    }
  } catch (error) {
    issues.push(errorIssue(error, "report"))
  }
  return issues
}

/** Build a self-contained, digest-bound Appraisal archival record. Invalid reports are rejected. */
export function createAppraisalRecord(plan: AppraisalPlan, dossier: Dossier, report: AppraisalReport): AppraisalRecord {
  const issues = verifyAppraisalReport(plan, dossier, report)
  if (issues.length > 0) {
    throw new CanonProofValidationError(`Cannot create Appraisal record (${issues.length} issue${issues.length === 1 ? "" : "s"})`, issues)
  }
  const body = canonicalClone({
    format: "canonproof.appraisal-record" as const,
    formatVersion: "1" as const,
    plan,
    dossier,
    report,
  })
  const digest = canonicalDigest(body)
  return deepFreeze({ ...body, digest })
}

/** Verify a self-contained Appraisal record, including its integrity digest and semantic recomputation. */
export function verifyAppraisalRecord(record: AppraisalRecord): Issue[] {
  const issues: Issue[] = []
  try {
    if (!isPlainObject(record)) return [issue("MALFORMED_RECORD", "record", "AppraisalRecord must be a plain object")]
    const raw = record as unknown as Record<string, unknown>
    const extra = keysIssue(raw, ["format", "formatVersion", "plan", "dossier", "report", "digest"], "record")
    if (extra !== undefined) issues.push(extra)
    if (raw.format !== "canonproof.appraisal-record") issues.push(issue("MALFORMED_RECORD", "record.format", "Unsupported record format"))
    if (raw.formatVersion !== "1") issues.push(issue("MALFORMED_RECORD", "record.formatVersion", "Unsupported record format version"))
    if (!isDigest(raw.digest)) issues.push(issue("MALFORMED_RECORD", "record.digest", "Record digest must be a canonical sha256 digest"))
    if (issues.length > 0) return issues
    const body = {
      format: raw.format,
      formatVersion: raw.formatVersion,
      plan: raw.plan,
      dossier: raw.dossier,
      report: raw.report,
    }
    if (canonicalDigest(body) !== raw.digest) {
      issues.push(issue("MALFORMED_RECORD", "record.digest", "Record digest does not match its content"))
    }
    issues.push(...verifyAppraisalReport(raw.plan as AppraisalPlan, raw.dossier as Dossier, raw.report as AppraisalReport).map((entry) => issue(entry.code, `record.${entry.path}`, entry.message)))
  } catch (error) {
    issues.push(errorIssue(error, "record"))
  }
  return issues
}

/** Convenience typed guards. `issues.length === 0` means verified. */
export function isVerified(issues: readonly Issue[]): boolean {
  return issues.length === 0
}

export { VALID as VERIFIED }
