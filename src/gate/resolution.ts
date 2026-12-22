import { canonicalDigest, deepFreeze, setOwn } from "../canonical.js"
import { CanonProofError } from "../errors.js"
import {
  categoricalStats,
  evaluateToleranceCondition,
  numericRepresentative,
  numericStats,
  tokenDistribution,
  uniqueMode,
  type CheckValue,
  type ToleranceCheck,
  type ToleranceCondition,
} from "../instruments/stats.js"
import type { Attempt, InvalidAttempt, TokenReading } from "../instruments/reading.js"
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
import { deriveSampleSeed, isModelVersionDrift } from "../instruments/sampling.js"
import type { JudgeProfile } from "../instruments/judge.js"
import type { LlmTokenDef, TokenValue } from "./schema.js"
import type { GatePlan } from "./plan.js"
import type { Case } from "./case.js"
import type { Verdict } from "./verdict.js"

export type AgreementConditionInput = ToleranceCondition | "unanimous"

/** Closed deterministic policy turning repeated LLM token readings into one typed value or unresolved. */
export interface ResolutionPolicy {
  id: string
  version: string
  /** Fixed planned design per pinned profile in v1. */
  samplesPerJudge: number
  /** Minimum valid readings carrying a concrete value. Abstentions do not count. */
  minValid: number
  /** Every condition must hold. `"unanimous"` is sugar for agreement >= 1. */
  agreement: AgreementConditionInput[]
}

export type ResolutionReason =
  | "missing_evidence"
  | "insufficient_valid_readings"
  | "tolerance_exceeded"
  | "indeterminate"
  | "instrument_drift"

export interface TokenProfileSummary {
  profileId: string
  profileVersion: string
  concreteReadings: number
  abstentions: number
  invalidAttempts: number
  distribution: { value: TokenValue; count: number }[]
}

export interface TokenSummary {
  validReadings: number
  concreteReadings: number
  abstentions: number
  invalidAttempts: number
  distribution: { value: TokenValue; count: number }[]
  byProfile: Record<string, TokenProfileSummary>
  statistics: Record<string, number | null>
}

export interface TokenResolution {
  tokenId: string
  schemaDigest: string
  evidenceDigest: string
  planDigest: string
  policyId: string
  policyVersion: string
  attempts: Attempt[]
  summary: TokenSummary
  checks: ToleranceCheck[]
  status: "resolved" | "unresolved"
  value?: TokenValue
  reason?: ResolutionReason
}

export interface GateResult {
  readonly ruleDigest: string
  readonly schemaDigest: string
  readonly planDigest: string
  verdict: Verdict
  /** Completed record with resolved LLM tokens materialized as `derived` facts. */
  case: Case
  /** One record for every LLM-resolved token the rule depends on. */
  resolutions: TokenResolution[]
}

export function normalizeAgreementCondition(condition: AgreementConditionInput): ToleranceCondition {
  if (condition === "unanimous") return { stat: "agreement", op: "gte", value: 1 }
  return { stat: condition.stat, op: condition.op, value: condition.value }
}

/** Empty summary used when required evidence is absent and no instrument is called. */
export function emptyTokenSummary(plan: GatePlan, tokenId: string): TokenSummary {
  const profiles = plan.instruments[tokenId] ?? []
  const byProfile: Record<string, TokenProfileSummary> = {}
  for (const profile of profiles) {
    setOwn(byProfile, profile.id, {
      profileId: profile.id,
      profileVersion: profile.version,
      concreteReadings: 0,
      abstentions: 0,
      invalidAttempts: 0,
      distribution: [],
    })
  }
  return {
    validReadings: 0,
    concreteReadings: 0,
    abstentions: 0,
    invalidAttempts: 0,
    distribution: [],
    byProfile,
    statistics: {},
  }
}

/** Build a missing_evidence resolution without calling any instrument. */
export function missingEvidenceResolution(plan: GatePlan, tokenId: string, evidenceDigest: string): TokenResolution {
  const token = plan.schema.tokens[tokenId]
  if (token === undefined || token.source !== "llm") {
    throw new CanonProofError("UNKNOWN_TOKEN", `No LLM token ${tokenId} in plan schema`)
  }
  return deepFreeze({
    tokenId,
    schemaDigest: plan.schema.digest,
    evidenceDigest,
    planDigest: plan.digest,
    policyId: token.resolution.id,
    policyVersion: token.resolution.version,
    attempts: [],
    summary: emptyTokenSummary(plan, tokenId),
    checks: [],
    status: "unresolved" as const,
    reason: "missing_evidence" as const,
  })
}

function assertTokenValue(token: LlmTokenDef, value: unknown): void {
  if (value === null) return
  if (token.type === "boolean" && typeof value !== "boolean") {
    throw new CanonProofError("MALFORMED_ATTEMPT", "Boolean token reading has a non-boolean value")
  }
  if (token.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
    throw new CanonProofError("MALFORMED_ATTEMPT", "Numeric token reading has a non-finite value")
  }
  if (token.type === "string" && typeof value !== "string") {
    throw new CanonProofError("MALFORMED_ATTEMPT", "String token reading has a non-string value")
  }
  if (token.type === "enum" && (typeof value !== "string" || !(token.enumValues ?? []).includes(value))) {
    throw new CanonProofError("MALFORMED_ATTEMPT", "Enum token reading is not one of the declared enumValues")
  }
}

/**
 * Pure, deterministic resolution of recorded Gate token attempts.
 * Models never call this and never choose the final value; they only contribute readings.
 */
export function resolveToken(
  plan: GatePlan,
  tokenId: string,
  evidenceDigest: string,
  attempts: readonly Attempt[],
): TokenResolution {
  const token = plan.schema.tokens[tokenId]
  if (token === undefined || token.source !== "llm") {
    throw new CanonProofError("UNKNOWN_TOKEN", `Token ${tokenId} is not an LLM-resolved token in this plan`)
  }
  if (typeof evidenceDigest !== "string" || evidenceDigest === "") {
    throw new CanonProofError("INVALID_INPUT", "evidenceDigest must be a non-empty string")
  }
  const profiles = plan.instruments[tokenId]
  if (profiles === undefined || profiles.length === 0) {
    throw new CanonProofError("INVALID_PLAN", `Gate plan has no authorized panel for token ${tokenId}`)
  }
  if (!Array.isArray(attempts)) malformedAttempt("attempts must be an array")

  const policy = token.resolution
  const profileByKey = new Map(profiles.map((profile) => [`${profile.id}@${profile.version}`, profile]))
  const expectedSlots: { profile: JudgeProfile; sampleIndex: number; slotKey: string }[] = []
  for (const profile of profiles) {
    for (let sampleIndex = 0; sampleIndex < policy.samplesPerJudge; sampleIndex += 1) {
      expectedSlots.push({ profile, sampleIndex, slotKey: `${profile.id}\u0000${sampleIndex}` })
    }
  }
  const slots = new Map<string, Attempt>()

  for (let ordinal = 0; ordinal < attempts.length; ordinal += 1) {
    const raw: unknown = attempts[ordinal]
    const label = `attempts[${ordinal}]`
    assertRecord(raw, label)
    if (raw.targetKind !== "gate_token") {
      malformedAttempt(`${label}: expected gate_token attempt, got ${String(raw.targetKind)}`)
    }
    assertNonEmptyString(raw.judgeProfileId, `${label}.judgeProfileId`)
    assertNonEmptyString(raw.judgeProfileVersion, `${label}.judgeProfileVersion`)
    const profileKey = `${raw.judgeProfileId}@${raw.judgeProfileVersion}`
    const profile = profileByKey.get(profileKey)
    if (profile === undefined) {
      throw new CanonProofError(
        "UNAUTHORIZED_ATTEMPT",
        `Attempt from unauthorized judge profile ${profileKey} for token ${tokenId}`,
      )
    }
    assertSampleIndex(raw.sampleIndex, policy.samplesPerJudge, `${label}.sampleIndex`)
    const slotKey = `${profile.id}\u0000${raw.sampleIndex}`
    if (slots.has(slotKey)) {
      malformedAttempt(`${label}: duplicate planned sample ${profile.id}@${profile.version}#${raw.sampleIndex}`)
    }
    const expectedSeed = deriveSampleSeed(profile, raw.sampleIndex)
    assertOnlyKeys(
      raw,
      raw.valid === false
        ? ["targetKind", "targetId", "targetVersion", "inputDigest", "judgeProfileId", "judgeProfileVersion", "actualModelVersion", "sampleIndex", "seed", "valid", "failure", "requestDigest", "rawDigest", "rawOutput"]
        : ["targetKind", "tokenId", "schemaDigest", "evidenceDigest", "judgeProfileId", "judgeProfileVersion", "actualModelVersion", "sampleIndex", "seed", "valid", "value", "evidence", "requestDigest", "rawDigest", "rawOutput"],
      label,
    )
    assertSeedMatches(raw.seed, expectedSeed, `${label}.seed`)
    assertOptionalActualModelVersion(raw.actualModelVersion, `${label}.actualModelVersion`)
    assertCanonicalDigest(raw.requestDigest, `${label}.requestDigest`)
    const actualModelVersion = raw.actualModelVersion as string | undefined

    let normalized: Attempt
    if (raw.valid === false) {
      if (raw.targetId !== tokenId || raw.targetVersion !== plan.schema.digest || raw.inputDigest !== evidenceDigest) {
        malformedAttempt(`${label}: invalid attempt does not belong to token ${tokenId} / this schema and evidence digest`)
      }
      assertFailure(raw.failure, `${label}.failure`)
      const commitment = normalizeRawCommitment(raw.rawDigest, raw.rawOutput, `${label}.raw`, false)
      if (raw.failure === "version_drift") {
        if (profile.kind !== "model" || actualModelVersion === undefined || actualModelVersion === profile.modelVersion) {
          malformedAttempt(`${label}: version_drift requires a reported runtime version different from the pinned model`)
        }
      } else if (profile.kind === "model" && isModelVersionDrift(profile, actualModelVersion)) {
        malformedAttempt(`${label}: drifted model reading must be recorded as version_drift`)
      }
      const invalid: InvalidAttempt = {
        targetKind: "gate_token",
        targetId: tokenId,
        targetVersion: plan.schema.digest,
        inputDigest: evidenceDigest,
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
      if (raw.tokenId !== tokenId || raw.schemaDigest !== plan.schema.digest || raw.evidenceDigest !== evidenceDigest) {
        malformedAttempt(`${label}: attempt does not belong to token ${tokenId} / this schema and evidence digest`)
      }
      assertTokenValue(token, raw.value)
      const commitment = normalizeRawCommitment(raw.rawDigest, raw.rawOutput, `${label}.raw`, true)!
      const evidence = assertEvidenceShape(raw.evidence, raw.value !== null, `${label}.evidence`)
      if (isModelVersionDrift(profile, actualModelVersion)) {
        const invalid: InvalidAttempt = {
          targetKind: "gate_token",
          targetId: tokenId,
          targetVersion: plan.schema.digest,
          inputDigest: evidenceDigest,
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
        const reading: TokenReading = {
          targetKind: "gate_token",
          tokenId,
          schemaDigest: plan.schema.digest,
          evidenceDigest,
          judgeProfileId: profile.id,
          judgeProfileVersion: profile.version,
          sampleIndex: raw.sampleIndex,
          value: raw.value as TokenValue | null,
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

  const profileState = new Map<string, { concrete: TokenValue[]; abstentions: number; invalid: number }>()
  for (const profile of profiles) profileState.set(profile.id, { concrete: [], abstentions: 0, invalid: 0 })
  const concrete: TokenValue[] = []
  let abstentions = 0
  let invalidAttempts = 0
  let driftDetected = false
  for (const attempt of normalizedAttempts) {
    const state = profileState.get(attempt.judgeProfileId)!
    if (attempt.valid === false) {
      invalidAttempts += 1
      state.invalid += 1
      if (attempt.failure === "version_drift") driftDetected = true
    } else if (attempt.value === null) {
      abstentions += 1
      state.abstentions += 1
    } else {
      concrete.push(attempt.value)
      state.concrete.push(attempt.value)
    }
  }

  const statistics =
    token.type === "number"
      ? numericStats(concrete as number[])
      : categoricalStats(concrete as (boolean | string)[])

  const byProfile: Record<string, TokenProfileSummary> = {}
  for (const profile of profiles) {
    const state = profileState.get(profile.id)!
    setOwn(byProfile, profile.id, {
      profileId: profile.id,
      profileVersion: profile.version,
      concreteReadings: state.concrete.length,
      abstentions: state.abstentions,
      invalidAttempts: state.invalid,
      distribution: tokenDistribution(state.concrete),
    })
  }
  const summary: TokenSummary = {
    validReadings: concrete.length + abstentions,
    concreteReadings: concrete.length,
    abstentions,
    invalidAttempts,
    distribution: tokenDistribution(concrete),
    byProfile,
    statistics,
  }
  const base = {
    tokenId,
    schemaDigest: plan.schema.digest,
    evidenceDigest,
    planDigest: plan.digest,
    policyId: policy.id,
    policyVersion: policy.version,
    attempts: normalizedAttempts,
    summary,
  }
  const unresolved = (reason: ResolutionReason, checks: ToleranceCheck[]): TokenResolution =>
    deepFreeze({ ...base, checks, status: "unresolved" as const, reason })

  if (concrete.length < policy.minValid) {
    return unresolved(driftDetected ? "instrument_drift" : "insufficient_valid_readings", [])
  }

  const checks = policy.agreement.map((input) =>
    evaluateToleranceCondition(normalizeAgreementCondition(input), statistics, "resolution"),
  )
  if (checks.some((check) => check.result === false)) return unresolved("tolerance_exceeded", checks)
  if (checks.some((check) => check.result === "unknown")) return unresolved("indeterminate", checks)

  let value: TokenValue
  if (token.type === "number") {
    value = numericRepresentative(concrete as number[])
  } else {
    const mode = uniqueMode(concrete as (boolean | string)[])
    if (mode === null) return unresolved("indeterminate", checks)
    value = mode
  }
  const resolved: TokenResolution = { ...base, checks, status: "resolved", value }
  return deepFreeze(resolved)
}

/** Digest of a resolution record, usable as fact provenance. */
export function resolutionDigest(resolution: TokenResolution): string {
  return canonicalDigest(resolution)
}
