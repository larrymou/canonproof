import test from "node:test"
import assert from "node:assert/strict"
import {
  CanonProofError,
  canonicalize,
  defineGatePlan,
  defineSchema,
  resolveToken,
  type LlmTokenDef,
  type ResolutionPolicy,
} from "../src/index.js"
import {
  MODEL_VERSION,
  gateProfile,
  invalidTokenAttempt,
  tokenReading,
} from "./helpers.js"

const amountToken: LlmTokenDef = {
  id: "requested_amount",
  type: "number",
  source: "llm",
  question: "What total amount is requested in the budget?",
  evidence: ["budget"],
  resolution: {
    id: "amount-agreement",
    version: "1",
    samplesPerJudge: 3,
    minValid: 3,
    agreement: [{ stat: "maxDelta", op: "lte", value: 1 }],
  },
}

const benefitToken: LlmTokenDef = {
  id: "public_benefit",
  type: "boolean",
  source: "llm",
  question: "Does the summary state a public benefit?",
  evidence: ["summary"],
  resolution: { id: "benefit-unanimity", version: "1", samplesPerJudge: 3, minValid: 3, agreement: ["unanimous"] },
}

const schema = defineSchema([amountToken, benefitToken])
const amountProfile = gateProfile("amount-reader", amountToken)
const benefitProfile = gateProfile("benefit-reader", benefitToken)
const plan = defineGatePlan(schema, { requested_amount: [amountProfile], public_benefit: [benefitProfile] })
const evidenceDigest = "sha256:test-evidence"

function readings(tokenId: string, values: (number | boolean | null)[], profile = tokenId === "requested_amount" ? amountProfile : benefitProfile) {
  return values.map((value, sampleIndex) => tokenReading(tokenId, schema.digest, evidenceDigest, value, { sampleIndex, profile }))
}

test("numeric token resolves to the median when readings satisfy declared precision", () => {
  const resolution = resolveToken(plan, "requested_amount", evidenceDigest, readings("requested_amount", [9840, 9841, 9840]))
  assert.equal(resolution.status, "resolved")
  assert.equal(resolution.value, 9840)
  assert.equal(resolution.reason, undefined)
  assert.equal(resolution.summary.concreteReadings, 3)
  assert.equal(resolution.summary.statistics.maxDelta, 1)
  assert.equal(resolution.summary.statistics.median, 9840)
  assert.deepEqual(resolution.checks.map((check) => [check.cond, check.result]), [["maxDelta|lte|1", true]])
  assert.deepEqual(resolution.summary.distribution, [
    { value: 9840, count: 2 },
    { value: 9841, count: 1 },
  ])
})

test("numeric disagreement beyond precision is unresolved tolerance_exceeded, never guessed", () => {
  const resolution = resolveToken(plan, "requested_amount", evidenceDigest, readings("requested_amount", [9840, 9841, 9839]))
  assert.equal(resolution.status, "unresolved")
  assert.equal(resolution.reason, "tolerance_exceeded")
  assert.equal(Object.hasOwn(resolution, "value"), false)
  assert.equal(resolution.checks[0]?.result, false)
  assert.equal(resolution.summary.statistics.maxDelta, 2)
})

test("boolean unanimity passes only when every concrete reading agrees", () => {
  const pass = resolveToken(plan, "public_benefit", evidenceDigest, readings("public_benefit", [true, true, true]))
  assert.equal(pass.status, "resolved")
  assert.equal(pass.value, true)
  assert.equal(pass.summary.statistics.agreement, 1)

  const fail = resolveToken(plan, "public_benefit", evidenceDigest, readings("public_benefit", [true, true, false]))
  assert.equal(fail.status, "unresolved")
  assert.equal(fail.reason, "tolerance_exceeded")
  assert.equal(Object.hasOwn(fail, "value"), false)
  assert.equal(fail.checks[0]?.cond, "agreement|gte|1")
  assert.equal(fail.checks[0]?.result, false)
  assert.equal(fail.summary.concreteReadings, 3)
})

test("honest abstentions are valid but do not count toward minValid or agreement", () => {
  const resolution = resolveToken(plan, "public_benefit", evidenceDigest, readings("public_benefit", [true, null, null]))
  assert.equal(resolution.status, "unresolved")
  assert.equal(resolution.reason, "insufficient_valid_readings")
  assert.equal(resolution.summary.validReadings, 3)
  assert.equal(resolution.summary.concreteReadings, 1)
  assert.equal(resolution.summary.abstentions, 2)
  assert.deepEqual(resolution.checks, [])
})

test("invalid attempts are recorded but never counted as zero, false or negative", () => {
  const attempts = [
    ...readings("public_benefit", [true]).slice(0, 1),
    invalidTokenAttempt("public_benefit", schema.digest, evidenceDigest, "refused", { sampleIndex: 1, profile: benefitProfile }),
    invalidTokenAttempt("public_benefit", schema.digest, evidenceDigest, "timeout", { sampleIndex: 2, profile: benefitProfile }),
  ]
  const resolution = resolveToken(plan, "public_benefit", evidenceDigest, attempts)
  assert.equal(resolution.status, "unresolved")
  assert.equal(resolution.reason, "insufficient_valid_readings")
  assert.equal(resolution.summary.invalidAttempts, 2)
  assert.equal(resolution.summary.concreteReadings, 1)
  assert.equal(resolution.attempts.length, 3)
})

test("model-version drift invalidates affected readings and yields instrument_drift when it prevents resolution", () => {
  const drifted = readings("public_benefit", [true, true, true]).map((reading) => ({
    ...reading,
    actualModelVersion: "model-x@2026-02-01",
  }))
  const resolution = resolveToken(plan, "public_benefit", evidenceDigest, drifted)
  assert.equal(resolution.status, "unresolved")
  assert.equal(resolution.reason, "instrument_drift")
  assert.equal(resolution.summary.concreteReadings, 0)
  assert.equal(resolution.summary.invalidAttempts, 3)
  assert.equal(
    resolution.attempts.every(
      (attempt) => attempt.valid === false && attempt.failure === "version_drift" && attempt.actualModelVersion === "model-x@2026-02-01",
    ),
    true,
  )

  const invalidDrift = readings("public_benefit", [true, true, true]).map((reading, index) =>
    index === 0
      ? reading
      : invalidTokenAttempt("public_benefit", schema.digest, evidenceDigest, "version_drift", {
          sampleIndex: index,
          profile: benefitProfile,
          actualModelVersion: "model-x@2026-02-01",
        }),
  )
  const second = resolveToken(plan, "public_benefit", evidenceDigest, invalidDrift)
  assert.equal(second.reason, "instrument_drift")
  assert.equal(second.summary.concreteReadings, 1)
})

test("drift or invalidity in some attempts does not poison resolution when enough unaffected readings remain", () => {
  const resilient: LlmTokenDef = {
    ...amountToken,
    resolution: {
      ...amountToken.resolution,
      id: "amount-resilient",
      minValid: 2,
      agreement: [{ stat: "maxDelta", op: "lte", value: 1 }],
    },
  }
  const resilientSchema = defineSchema([resilient])
  const profile = gateProfile("amount-reader", resilient)
  const resilientPlan = defineGatePlan(resilientSchema, { requested_amount: [profile] })
  const digest = "sha256:resilient"
  const attempts = [
    tokenReading("requested_amount", resilientSchema.digest, digest, 100, { sampleIndex: 0, profile, actualModelVersion: MODEL_VERSION }),
    tokenReading("requested_amount", resilientSchema.digest, digest, 101, { sampleIndex: 1, profile }),
    invalidTokenAttempt("requested_amount", resilientSchema.digest, digest, "refused", { sampleIndex: 2, profile }),
  ]
  const resolution = resolveToken(resilientPlan, "requested_amount", digest, attempts)
  assert.equal(resolution.status, "resolved")
  assert.equal(resolution.value, 100.5)
  assert.equal(resolution.summary.concreteReadings, 2)
  assert.equal(resolution.summary.invalidAttempts, 1)
})

test("a unique mode resolves when the declared agreement threshold is met; an exact tie is indeterminate", () => {
  const tone: LlmTokenDef = {
    id: "tone",
    type: "enum",
    source: "llm",
    enumValues: ["calm", "tense"],
    question: "Is the notice calm or tense?",
    evidence: ["notice"],
    resolution: {
      id: "tone-majority",
      version: "1",
      samplesPerJudge: 4,
      minValid: 4,
      agreement: [{ stat: "agreement", op: "gte", value: 0.5 }],
    },
  }
  const toneSchema = defineSchema([tone])
  const profile = gateProfile("tone-reader", tone)
  const tonePlan = defineGatePlan(toneSchema, { tone: [profile] })
  const digest = "sha256:tone"
  const make = (values: ("calm" | "tense")[]) =>
    values.map((value, sampleIndex) => tokenReading("tone", toneSchema.digest, digest, value, { sampleIndex, profile }))

  const resolved = resolveToken(tonePlan, "tone", digest, make(["calm", "calm", "calm", "tense"]))
  assert.equal(resolved.status, "resolved")
  assert.equal(resolved.value, "calm")

  const tied = resolveToken(tonePlan, "tone", digest, make(["calm", "calm", "tense", "tense"]))
  assert.equal(tied.status, "unresolved")
  assert.equal(tied.reason, "indeterminate")
  assert.equal(tied.checks[0]?.result, true)

  assert.throws(
    () => resolveToken(tonePlan, "tone", digest, [tokenReading("tone", toneSchema.digest, digest, "angry", { profile })]),
    CanonProofError,
  )
})

test("resolution is deterministic and includes per-profile breakdown for multi-profile panels", () => {
  const secondProfile = gateProfile("benefit-second", benefitToken)
  const multiPolicy: ResolutionPolicy = {
    id: "benefit-multi",
    version: "1",
    samplesPerJudge: 2,
    minValid: 3,
    agreement: ["unanimous"],
  }
  const multiToken: LlmTokenDef = { ...benefitToken, resolution: multiPolicy }
  const multiSchema = defineSchema([multiToken])
  const multiPlan = defineGatePlan(multiSchema, { public_benefit: [benefitProfile, secondProfile] })
  const digest = "sha256:multi"
  const attempts = [
    tokenReading("public_benefit", multiSchema.digest, digest, true, { sampleIndex: 0, profile: benefitProfile }),
    tokenReading("public_benefit", multiSchema.digest, digest, true, { sampleIndex: 1, profile: benefitProfile }),
    tokenReading("public_benefit", multiSchema.digest, digest, true, { sampleIndex: 0, profile: secondProfile }),
    tokenReading("public_benefit", multiSchema.digest, digest, false, { sampleIndex: 1, profile: secondProfile }),
  ]
  const first = resolveToken(multiPlan, "public_benefit", digest, attempts)
  const second = resolveToken(multiPlan, "public_benefit", digest, attempts)
  assert.equal(first.status, "unresolved")
  assert.equal(first.reason, "tolerance_exceeded")
  assert.equal(canonicalize(first), canonicalize(second))
  assert.equal(first.summary.byProfile["benefit-reader"]?.concreteReadings, 2)
  assert.equal(first.summary.byProfile["benefit-second"]?.concreteReadings, 2)
  assert.equal(first.summary.byProfile["benefit-reader"]?.distribution[0]?.count, 2)
})
