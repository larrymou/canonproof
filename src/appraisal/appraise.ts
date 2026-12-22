import { canonicalDigest, deepFreeze, setOwn } from "../canonical.js"
import { CanonProofError } from "../errors.js"
import { evaluateToleranceCondition, numericDistribution, numericStats } from "../instruments/stats.js"
import { deriveSampleSeed, isModelVersionDrift } from "../instruments/sampling.js"
import type { Attempt, InvalidAttempt, Reading } from "../instruments/reading.js"
import type { JudgeProfile } from "../instruments/judge.js"
import {
  assertCanonicalDigest,
  assertEvidenceShape,
  assertFailure,
  assertNonEmptyString,
  assertOnlyKeys,
  assertOptionalActualModelVersion,
  assertRecord,
  assertSampleIndex,
  assertSeedMatches,
  malformedAttempt,
  normalizeRawCommitment,
} from "../instruments/attempt-validation.js"
import type { AppraisalPlan } from "./tolerance.js"
import type { AppraisalProfileSummary, AppraisalReason, AppraisalReport, AppraisalSummary } from "./report.js"

function emptySummary(plan: AppraisalPlan): AppraisalSummary {
  const byProfile: Record<string, AppraisalProfileSummary> = {}
  for (const judge of plan.judges) {
    setOwn(byProfile, judge.id, {
      profileId: judge.id,
      profileVersion: judge.version,
      validReadings: 0,
      invalidAttempts: 0,
      values: [],
    })
  }
  return { validReadings: 0, invalidAttempts: 0, distribution: [], byProfile, statistics: numericStats([]) }
}

function baseReport(plan: AppraisalPlan, dossierDigest: string, attempts: Attempt[], summary: AppraisalSummary) {
  return {
    standardId: plan.standard.id,
    standardVersion: plan.standard.version,
    standardDigest: plan.standardDigest,
    toleranceId: plan.standard.tolerance.id,
    toleranceVersion: plan.standard.tolerance.version,
    planDigest: plan.digest,
    dossierDigest,
    panel: plan.judges.map((judge) => ({ profileId: judge.id, profileVersion: judge.version })),
    attempts,
    summary,
  }
}

/** Attach an integrity digest over every other report field. */
export function withReportDigest<T extends object>(body: T): T & { reportDigest: string } {
  return { ...body, reportDigest: canonicalDigest(body) }
}

/** Deterministic report when required context is absent; no judge is called. */
export function missingContextReport(plan: AppraisalPlan, dossierDigest: string, missingContext: string[]): AppraisalReport {
  const report = withReportDigest({
    ...baseReport(plan, dossierDigest, [], emptySummary(plan)),
    checks: [],
    status: "unknown" as const,
    reason: "missing_context" as const,
    missingContext: [...missingContext],
  }) as AppraisalReport
  return deepFreeze(report)
}

/**
 * Pure, deterministic Appraisal decision over a complete recorded transcript.
 * Stability is a gate on any determination: excess variance voids the result as unknown/tolerance_exceeded,
 * even if a mean or median crosses an accept or reject threshold. Invalid attempts are never negative grades.
 *
 * The transcript must contain exactly one attempt for every planned (profile, sampleIndex) slot.
 * A partial or duplicated transcript is malformed and never yields an appraisal outcome.
 */
export function appraise(plan: AppraisalPlan, dossierDigest: string, attempts: readonly Attempt[]): AppraisalReport {
  if (typeof dossierDigest !== "string" || dossierDigest === "") {
    throw new CanonProofError("INVALID_INPUT", "dossierDigest must be a non-empty string")
  }
  if (!Array.isArray(attempts)) malformedAttempt("attempts must be an array")
  const profileById = new Map(plan.judges.map((judge) => [judge.id, judge]))
  const tolerance = plan.standard.tolerance
  const expectedSlots: { profile: JudgeProfile; sampleIndex: number; slotKey: string }[] = []
  for (const profile of plan.judges) {
    for (let sampleIndex = 0; sampleIndex < tolerance.samplesPerJudge; sampleIndex += 1) {
      expectedSlots.push({ profile, sampleIndex, slotKey: `${profile.id}\u0000${sampleIndex}` })
    }
  }
  const slots = new Map<string, Attempt>()

  for (let ordinal = 0; ordinal < attempts.length; ordinal += 1) {
    const raw: unknown = attempts[ordinal]
    const label = `attempts[${ordinal}]`
    assertRecord(raw, label)
    if (raw.targetKind !== "appraisal") {
      malformedAttempt(`${label}: expected appraisal attempt, got ${String(raw.targetKind)}`)
    }
    assertNonEmptyString(raw.judgeProfileId, `${label}.judgeProfileId`)
    assertNonEmptyString(raw.judgeProfileVersion, `${label}.judgeProfileVersion`)
    const profile = profileById.get(raw.judgeProfileId)
    if (profile === undefined || profile.version !== raw.judgeProfileVersion) {
      throw new CanonProofError(
        "UNAUTHORIZED_ATTEMPT",
        `Attempt from unauthorized judge profile ${raw.judgeProfileId}@${raw.judgeProfileVersion}`,
      )
    }
    assertSampleIndex(raw.sampleIndex, tolerance.samplesPerJudge, `${label}.sampleIndex`)
    const slotKey = `${profile.id}\u0000${raw.sampleIndex}`
    if (slots.has(slotKey)) {
      malformedAttempt(`${label}: duplicate planned sample ${profile.id}@${profile.version}#${raw.sampleIndex}`)
    }
    const expectedSeed = deriveSampleSeed(profile, raw.sampleIndex)
    assertOnlyKeys(
      raw,
      raw.valid === false
        ? ["targetKind", "targetId", "targetVersion", "inputDigest", "judgeProfileId", "judgeProfileVersion", "actualModelVersion", "sampleIndex", "seed", "valid", "failure", "requestDigest", "rawDigest", "rawOutput"]
        : ["targetKind", "standardId", "standardVersion", "dossierDigest", "judgeProfileId", "judgeProfileVersion", "actualModelVersion", "sampleIndex", "seed", "valid", "value", "evidence", "requestDigest", "rawDigest", "rawOutput"],
      label,
    )
    assertSeedMatches(raw.seed, expectedSeed, `${label}.seed`)
    assertOptionalActualModelVersion(raw.actualModelVersion, `${label}.actualModelVersion`)
    assertCanonicalDigest(raw.requestDigest, `${label}.requestDigest`)
    const actualModelVersion = raw.actualModelVersion as string | undefined

    let normalized: Attempt
    if (raw.valid === false) {
      if (
        raw.targetId !== plan.standard.id ||
        raw.targetVersion !== plan.standard.version ||
        raw.inputDigest !== dossierDigest
      ) {
        malformedAttempt(`${label}: invalid attempt does not belong to this standard version and dossier digest`)
      }
      assertFailure(raw.failure, `${label}.failure`)
      const commitment = normalizeRawCommitment(raw.rawDigest, raw.rawOutput, `${label}.raw`, false)
      if (raw.failure === "version_drift") {
        if (profile.kind !== "model" || actualModelVersion === undefined || actualModelVersion === profile.modelVersion) {
          malformedAttempt(`${label}: version_drift requires a reported runtime version different from the pinned model`)
        }
      } else if (profile.kind === "model" && isModelVersionDrift(profile, actualModelVersion)) {
        malformedAttempt(`${label}: drifted judge reading must be recorded as version_drift`)
      }
      const invalid: InvalidAttempt = {
        targetKind: "appraisal",
        targetId: plan.standard.id,
        targetVersion: plan.standard.version,
        inputDigest: dossierDigest,
        judgeProfileId: profile.id,
        judgeProfileVersion: profile.version,
        sampleIndex: raw.sampleIndex,
        valid: false,
        failure: raw.failure,
        requestDigest: raw.requestDigest,
      }
      if (expectedSeed !== undefined) invalid.seed = expectedSeed
      if (commitment !== undefined) {
        invalid.rawDigest = commitment.rawDigest
        invalid.rawOutput = commitment.rawOutput
      }
      if (actualModelVersion !== undefined) invalid.actualModelVersion = actualModelVersion
      normalized = invalid
    } else if (raw.valid === true) {
      if (
        raw.standardId !== plan.standard.id ||
        raw.standardVersion !== plan.standard.version ||
        raw.dossierDigest !== dossierDigest
      ) {
        malformedAttempt(`${label}: attempt does not belong to this standard version and dossier digest`)
      }
      if (
        typeof raw.value !== "number" ||
        !Number.isFinite(raw.value) ||
        raw.value < plan.standard.rubric.scale.min ||
        raw.value > plan.standard.rubric.scale.max ||
        ((plan.standard.rubric.scale.type === "integer" || plan.standard.rubric.scale.type === "ordinal") &&
          !Number.isInteger(raw.value))
      ) {
        malformedAttempt(`${label}: recorded Appraisal reading is off the ratified scale [${plan.standard.rubric.scale.min}, ${plan.standard.rubric.scale.max}]`)
      }
      const commitment = normalizeRawCommitment(raw.rawDigest, raw.rawOutput, `${label}.raw`, true)!
      const evidence = assertEvidenceShape(
        raw.evidence,
        plan.standard.rubric.evidence === "required",
        `${label}.evidence`,
      )
      if (isModelVersionDrift(profile, actualModelVersion)) {
        const invalid: InvalidAttempt = {
          targetKind: "appraisal",
          targetId: plan.standard.id,
          targetVersion: plan.standard.version,
          inputDigest: dossierDigest,
          judgeProfileId: profile.id,
          judgeProfileVersion: profile.version,
          actualModelVersion: actualModelVersion!,
          sampleIndex: raw.sampleIndex,
          valid: false,
          failure: "version_drift",
          requestDigest: raw.requestDigest,
          rawDigest: commitment.rawDigest,
          rawOutput: commitment.rawOutput,
        }
        if (expectedSeed !== undefined) invalid.seed = expectedSeed
        normalized = invalid
      } else {
        const reading: Reading = {
          targetKind: "appraisal",
          standardId: plan.standard.id,
          standardVersion: plan.standard.version,
          dossierDigest,
          judgeProfileId: profile.id,
          judgeProfileVersion: profile.version,
          sampleIndex: raw.sampleIndex,
          value: raw.value,
          evidence,
          valid: true,
          requestDigest: raw.requestDigest,
          rawDigest: commitment.rawDigest,
          rawOutput: commitment.rawOutput,
        }
        if (expectedSeed !== undefined) reading.seed = expectedSeed
        if (actualModelVersion !== undefined) reading.actualModelVersion = actualModelVersion
        normalized = reading
      }
    } else {
      malformedAttempt(`${label}.valid must be true or false`)
    }
    slots.set(slotKey, normalized)
  }

  const missingSlots = expectedSlots.filter((slot) => !slots.has(slot.slotKey))
  if (missingSlots.length > 0) {
    malformedAttempt(
      `Missing planned attempts: ${missingSlots
        .map((slot) => `${slot.profile.id}@${slot.profile.version}#${slot.sampleIndex}`)
        .join(", ")}`,
    )
  }
  const normalizedAttempts: Attempt[] = expectedSlots.map((slot) => slots.get(slot.slotKey) as Attempt)

  const states = new Map<string, { values: number[]; invalid: number }>()
  for (const judge of plan.judges) states.set(judge.id, { values: [], invalid: 0 })
  let invalidAttempts = 0
  let driftDetected = false
  for (const attempt of normalizedAttempts) {
    const state = states.get(attempt.judgeProfileId)!
    if (attempt.valid === false) {
      invalidAttempts += 1
      state.invalid += 1
      if (attempt.failure === "version_drift") driftDetected = true
    } else {
      state.values.push((attempt as Reading).value)
    }
  }

  const allValues: number[] = []
  let validReadings = 0
  const byProfile: Record<string, AppraisalProfileSummary> = {}
  for (const judge of plan.judges) {
    const state = states.get(judge.id)!
    validReadings += state.values.length
    allValues.push(...state.values)
    setOwn(byProfile, judge.id, {
      profileId: judge.id,
      profileVersion: judge.version,
      validReadings: state.values.length,
      invalidAttempts: state.invalid,
      values: [...state.values],
    })
  }
  const statistics = numericStats(allValues)
  const summary: AppraisalSummary = {
    validReadings,
    invalidAttempts,
    distribution: numericDistribution(allValues),
    byProfile,
    statistics,
  }
  const base = baseReport(plan, dossierDigest, normalizedAttempts, summary)
  const unresolved = (reason: AppraisalReason, checks: AppraisalReport["checks"]): AppraisalReport =>
    deepFreeze(withReportDigest({ ...base, checks, status: "unknown" as const, reason }))

  const requiredPerJudge = tolerance.minValidPerJudge ?? 1
  const profileBelowMinimum = plan.judges.some((judge) => (states.get(judge.id)?.values.length ?? 0) < requiredPerJudge)
  if (validReadings < tolerance.minValid || profileBelowMinimum) {
    return unresolved(driftDetected ? "instrument_drift" : "insufficient_valid_readings", [])
  }

  const stabilityChecks = tolerance.stability.map((condition) => evaluateToleranceCondition(condition, statistics, "stability"))
  const acceptChecks = tolerance.accept.map((condition) => evaluateToleranceCondition(condition, statistics, "accept"))
  const rejectChecks = tolerance.reject.map((condition) => evaluateToleranceCondition(condition, statistics, "reject"))
  const checks = [...stabilityChecks, ...acceptChecks, ...rejectChecks]
  if (stabilityChecks.some((check) => check.result !== true)) return unresolved("tolerance_exceeded", checks)

  const acceptHolds = acceptChecks.length > 0 && acceptChecks.every((check) => check.result === true)
  const rejectHolds = rejectChecks.length > 0 && rejectChecks.every((check) => check.result === true)
  if (acceptHolds && !rejectHolds) return deepFreeze(withReportDigest({ ...base, checks, status: "pass" as const }))
  if (rejectHolds && !acceptHolds) return deepFreeze(withReportDigest({ ...base, checks, status: "fail" as const }))
  return unresolved("indeterminate", checks)
}
