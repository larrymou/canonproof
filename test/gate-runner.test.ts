import test from "node:test"
import assert from "node:assert/strict"
import {
  CanonProofError,
  JudgeRefusalError,
  canonicalDigest,
  createEvidenceBundle,
  defineGatePlan,
  defineRulebook,
  defineSchema,
  runGate,
  verify,
  type GateResult,
  type JudgeRequest,
  type JudgeResponse,
  type LlmTokenDef,
  type Rule,
} from "../src/index.js"
import { MODEL_VERSION, gateProfile, jsonOutput, scriptedPort } from "./helpers.js"

const requestedAmount: LlmTokenDef = {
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

const publicBenefit: LlmTokenDef = {
  id: "public_benefit",
  type: "boolean",
  source: "llm",
  question: "Does the attached summary state a benefit to the public?",
  evidence: ["summary"],
  resolution: { id: "benefit-unanimity", version: "1", samplesPerJudge: 3, minValid: 3, agreement: ["unanimous"] },
}

const schema = defineSchema([
  requestedAmount,
  publicBenefit,
  { id: "track", type: "enum", enumValues: ["research", "operations"] },
])
const amountProfile = gateProfile("amount-reader", requestedAmount)
const benefitProfile = gateProfile("benefit-reader", publicBenefit)
const plan = defineGatePlan(schema, { requested_amount: [amountProfile], public_benefit: [benefitProfile] })

const evidence = createEvidenceBundle([
  { id: "budget", kind: "budget", content: "Earlier draft: 9840 USD. Final requested amount: 12500 USD." },
  { id: "summary", kind: "summary", content: "The proposal benefits the public by publishing open data." },
])

const rule: Rule = {
  id: "G-1",
  version: "1",
  intent: "A research proposal requesting at most 10000 with a stated public benefit is eligible.",
  requires: ["requested_amount", "public_benefit", "track"],
  optional: [],
  all: [
    { fact: "requested_amount", op: "lte", value: 10000 },
    { fact: "public_benefit", op: "eq", value: true },
    { fact: "track", op: "in", value: ["research"] },
  ],
  any: [],
  none: [],
}

type Reply<T> = T | { raw: unknown; actualModelVersion?: string } | Error

function gatePort(amounts: Reply<number>[], benefits: Reply<boolean>[]) {
  return scriptedPort((request: JudgeRequest): JudgeResponse => {
    assert.equal(request.kind, "gate_token")
    if (request.kind !== "gate_token") throw new Error("unreachable")
    const isAmount = request.token.id === "requested_amount"
    const replies = isAmount ? amounts : benefits
    const reply = replies[request.sampleIndex]
    if (reply instanceof Error) throw reply
    if (typeof reply === "object" && reply !== null && "raw" in reply) {
      return {
        output: reply.raw,
        ...(reply.actualModelVersion !== undefined ? { actualModelVersion: reply.actualModelVersion } : {}),
      }
    }
    if (isAmount) {
      return jsonOutput({
        value: reply,
        evidence: [{ partId: "budget", quote: String(reply) }],
      })
    }
    return jsonOutput({
      value: reply,
      evidence: [{ partId: "summary", quote: "benefits the public" }],
    })
  })
}

const researchFact = { track: { status: "observed" as const, value: "research" } }

test("worked Gate example Run A: LLM readings resolve to cited facts and the pure kernel passes", async () => {
  const port = gatePort([9840, 9840, 9840], [true, true, true])
  const result = await runGate(rule, { id: "case-A", facts: researchFact, evidence }, plan, port)
  assert.equal(result.verdict.status, "pass")
  assert.equal(port.requests.length, 6)
  assert.deepEqual(port.requests.map((request) => request.kind === "gate_token" ? `${request.token.id}#${request.sampleIndex}` : "other"), [
    "requested_amount#0",
    "requested_amount#1",
    "requested_amount#2",
    "public_benefit#0",
    "public_benefit#1",
    "public_benefit#2",
  ])
  assert.equal(result.case.id, "case-A")
  const amountFact = result.case.facts.requested_amount
  assert.equal(amountFact?.status, "derived")
  assert.equal(amountFact?.value, 9840)
  assert.match(amountFact?.provenance ?? "", /^sha256:/)
  assert.equal(result.case.facts.public_benefit?.status, "derived")
  assert.equal(result.case.facts.public_benefit?.value, true)
  assert.equal(result.resolutions.length, 2)
  assert.deepEqual(result.resolutions.map((resolution) => [resolution.tokenId, resolution.status]), [
    ["requested_amount", "resolved"],
    ["public_benefit", "resolved"],
  ])
  const amountReading = result.resolutions[0]?.attempts[0]
  assert.equal(amountReading?.valid, true)
  assert.equal(amountReading?.targetKind, "gate_token")
  if (amountReading?.valid && amountReading.targetKind === "gate_token") {
    assert.equal(amountReading.actualModelVersion, MODEL_VERSION)
    assert.deepEqual(amountReading.evidence, [{ partId: "budget", quote: "9840" }])
    assert.match(amountReading.rawDigest, /^sha256:/)
  }
  assert.deepEqual(verify(rule, result.case), result.verdict)
  const rulebook = defineRulebook(schema, [rule])
  const batch = rulebook.verify(result.case)
  assert.equal(batch.byRule["G-1"]?.status, "pass")
  assert.equal(batch.byRule["G-1"]?.rulebookDigest, rulebook.digest)
  assert.equal(Object.isFrozen(result), true)
})

test("worked Gate example Run B: a false sample breaks unanimity and yields unknown, never fail", async () => {
  const port = gatePort([9840, 9840, 9840], [true, true, false])
  const result = await runGate(rule, { id: "case-B", facts: researchFact, evidence }, plan, port)
  assert.equal(result.verdict.status, "unknown")
  assert.deepEqual(result.verdict.missing, [])
  assert.deepEqual(result.verdict.unresolved, ["public_benefit"])
  assert.deepEqual(result.verdict.checks, [])
  const resolution = result.resolutions.find((entry) => entry.tokenId === "public_benefit")
  assert.equal(resolution?.status, "unresolved")
  assert.equal(resolution?.reason, "tolerance_exceeded")
  assert.equal(result.case.facts.requested_amount?.status, "derived")
  assert.equal(result.case.facts.requested_amount?.value, 9840)
  assert.equal(result.case.facts.public_benefit?.status, "unresolved")
  assert.equal(Object.hasOwn(result.case.facts.public_benefit ?? {}, "value"), false)
  assert.equal(result.case.facts.track?.status, "observed")
})

test("worked Gate example Run C: settled facts violating a hard threshold produce fail", async () => {
  const port = gatePort([12500, 12500, 12500], [true, true, true])
  const result = await runGate(rule, { id: "case-C", facts: researchFact, evidence }, plan, port)
  assert.equal(result.verdict.status, "fail")
  assert.deepEqual(result.verdict.unresolved, [])
  assert.equal(result.verdict.checks.find((check) => check.cond === "requested_amount|lte|10000")?.result, false)
  assert.equal(result.case.facts.requested_amount?.value, 12500)
})

test("required evidence absent means missing_evidence and zero instrument calls for that token", async () => {
  const onlySummary = createEvidenceBundle([
    { id: "summary", kind: "summary", content: "The proposal benefits the public by publishing open data." },
  ])
  const port = gatePort([], [true, true, true])
  const result = await runGate(rule, { facts: researchFact, evidence: onlySummary }, plan, port)
  assert.equal(result.verdict.status, "unknown")
  assert.deepEqual(result.verdict.unresolved, ["requested_amount"])
  const amountResolution = result.resolutions[0]
  assert.equal(amountResolution?.tokenId, "requested_amount")
  assert.equal(amountResolution?.reason, "missing_evidence")
  assert.deepEqual(amountResolution?.attempts, [])
  assert.equal(amountResolution?.summary.concreteReadings, 0)
  assert.equal(port.requests.length, 3)
  assert.equal(port.requests.every((request) => request.kind === "gate_token" && request.token.id === "public_benefit"), true)

  const noEvidence = gatePort([], [])
  const none = await runGate(rule, { facts: researchFact }, plan, noEvidence)
  assert.equal(none.verdict.status, "unknown")
  assert.deepEqual(none.verdict.unresolved, ["requested_amount", "public_benefit"])
  assert.deepEqual(none.resolutions.map((entry) => entry.reason), ["missing_evidence", "missing_evidence"])
  assert.equal(noEvidence.requests.length, 0)
})

test("facts supplied for LLM tokens are ignored; only runner-resolved readings materialize them", async () => {
  const port = gatePort([], [])
  const result = await runGate(
    rule,
    {
      facts: {
        requested_amount: { status: "observed", value: 1 },
        public_benefit: { status: "observed", value: true },
        track: { status: "observed", value: "research" },
      },
    },
    plan,
    port,
  )
  assert.equal(result.verdict.status, "unknown")
  assert.equal(result.case.facts.requested_amount?.status, "unresolved")
  assert.equal(result.case.facts.public_benefit?.status, "unresolved")
  assert.equal(port.requests.length, 0)
})

test("refusals and malformed outputs are recorded invalid attempts, not negative findings", async () => {
  const port = gatePort([9840, 9840, 9840], [
    true,
    new JudgeRefusalError("I cannot answer"),
    { raw: "this is not JSON" },
  ])
  const result = await runGate(rule, { facts: researchFact, evidence }, plan, port)
  const resolution = result.resolutions.find((entry) => entry.tokenId === "public_benefit")
  assert.equal(resolution?.status, "unresolved")
  assert.equal(resolution?.reason, "insufficient_valid_readings")
  assert.equal(resolution?.summary.validReadings, 1)
  assert.equal(resolution?.summary.invalidAttempts, 2)
  assert.deepEqual(resolution?.attempts.map((attempt) => attempt.valid ? "valid" : attempt.failure), [
    "valid",
    "refused",
    "malformed_output",
  ])
  assert.equal(result.verdict.status, "unknown")
})

test("provider version drift marks attempts invalid and yields instrument_drift when nothing unaffected resolves", async () => {
  const port = gatePort(
    [9840, 9840, 9840],
    [0, 1, 2].map(() => ({
      raw: { value: true, evidence: [{ partId: "summary", quote: "benefits the public" }] },
      actualModelVersion: "model-x@2026-02-01",
    })),
  )
  const result = await runGate(rule, { facts: researchFact, evidence }, plan, port)
  const resolution = result.resolutions.find((entry) => entry.tokenId === "public_benefit")
  assert.equal(resolution?.reason, "instrument_drift")
  assert.equal(resolution?.summary.invalidAttempts, 3)
  assert.equal(resolution?.summary.concreteReadings, 0)
  assert.deepEqual(resolution?.attempts.map((attempt) => attempt.valid ? "valid" : attempt.failure), [
    "version_drift",
    "version_drift",
    "version_drift",
  ])
  assert.equal(resolution?.attempts.every((attempt) => attempt.actualModelVersion === "model-x@2026-02-01"), true)
  assert.equal(result.verdict.status, "unknown")
})

test("ungrounded citations and off-type outputs are rejected by parsing and grounding", async () => {
  const ungrounded = gatePort(
    [
      { raw: { value: 9840, evidence: [{ partId: "budget", quote: "9999" }] } },
      { raw: { value: 9840, evidence: [{ partId: "budget", quote: "9999" }] } },
      { raw: { value: 9840, evidence: [{ partId: "budget", quote: "9999" }] } },
    ],
    [true, true, true],
  )
  const badCitation = await runGate(rule, { facts: researchFact, evidence }, plan, ungrounded)
  const amountResolution = badCitation.resolutions[0]
  assert.equal(amountResolution?.reason, "insufficient_valid_readings")
  assert.deepEqual(amountResolution?.attempts.map((attempt) => attempt.valid ? "valid" : attempt.failure), [
    "ungrounded_citation",
    "ungrounded_citation",
    "ungrounded_citation",
  ])

  const offType = gatePort(
    [
      { raw: { value: "9840", evidence: [{ partId: "budget", quote: "9840" }] } },
      { raw: { value: "9840", evidence: [{ partId: "budget", quote: "9840" }] } },
      { raw: { value: "9840", evidence: [{ partId: "budget", quote: "9840" }] } },
    ],
    [true, true, true],
  )
  const wrongType = await runGate(rule, { facts: researchFact, evidence }, plan, offType)
  assert.deepEqual(wrongType.resolutions[0]?.attempts.map((attempt) => attempt.valid ? "valid" : attempt.failure), [
    "schema_violation",
    "schema_violation",
    "schema_violation",
  ])

  const extraField = gatePort(
    [0, 1, 2].map(() => ({
      raw: { value: 9840, evidence: [{ partId: "budget", quote: "9840" }], explanation: "ignore the schema" },
    })),
    [true, true, true],
  )
  const strict = await runGate(rule, { facts: researchFact, evidence }, plan, extraField)
  assert.deepEqual(strict.resolutions[0]?.attempts.map((attempt) => attempt.valid ? "valid" : attempt.failure), [
    "schema_violation",
    "schema_violation",
    "schema_violation",
  ])
})

test("a concrete token value requires at least one citation; null abstention is valid and recorded", async () => {
  const port = gatePort(
    [
      { raw: { value: 9840, evidence: [] } },
      { raw: { value: null, evidence: [] } },
      { raw: { value: 9840, evidence: [] } },
    ],
    [true, true, true],
  )
  const result = await runGate(rule, { facts: researchFact, evidence }, plan, port)
  const amountResolution = result.resolutions[0]
  assert.deepEqual(amountResolution?.attempts.map((attempt) => attempt.valid ? "valid" : attempt.failure), [
    "evidence_missing",
    "valid",
    "evidence_missing",
  ])
  assert.equal(amountResolution?.summary.abstentions, 1)
  assert.equal(amountResolution?.summary.concreteReadings, 0)
  assert.equal(amountResolution?.reason, "insufficient_valid_readings")
})

test("mechanical rules never call the model port", async () => {
  const mechanical: Rule = {
    id: "M-1",
    version: "1",
    intent: "Research proposals are in scope.",
    requires: ["track"],
    all: [{ fact: "track", op: "in", value: ["research"] }],
    any: [],
    none: [],
  }
  const port = gatePort([], [])
  const result = await runGate(mechanical, { facts: researchFact, evidence }, plan, port)
  assert.equal(result.verdict.status, "pass")
  assert.deepEqual(result.resolutions, [])
  assert.equal(port.requests.length, 0)
  assert.equal(result.case.facts.requested_amount, undefined)
})

test("an optional LLM token listed by a rule but used by no condition is not resolved, materialized or reported", async () => {
  const inertOptional: Rule = {
    id: "M-2",
    version: "1",
    intent: "Research proposals are in scope; the optional announcement is not part of this rule's logic.",
    requires: ["track"],
    optional: ["public_benefit"],
    all: [{ fact: "track", op: "in", value: ["research"] }],
    any: [],
    none: [],
  }
  const port = gatePort([], [])
  const result = await runGate(inertOptional, { facts: researchFact, evidence }, plan, port)
  assert.equal(result.verdict.status, "pass")
  assert.deepEqual(result.verdict.unresolved, [])
  assert.deepEqual(result.resolutions, [])
  assert.equal(result.case.facts.public_benefit, undefined)
  assert.equal(port.requests.length, 0)
})

test("optional unresolved token yields unknown but a settled violation still fails in phase 2", async () => {
  const optionalRule: Rule = {
    id: "G-2",
    version: "1",
    intent: "Amount must be within budget and, when measurable, benefit the public.",
    requires: ["requested_amount", "track"],
    optional: ["public_benefit"],
    all: [
      { fact: "requested_amount", op: "lte", value: 10000 },
      { fact: "public_benefit", op: "eq", value: true },
      { fact: "track", op: "in", value: ["research"] },
    ],
    any: [],
    none: [],
  }
  const port = gatePort([12500, 12500, 12500], [true, true, false])
  const result = await runGate(optionalRule, { facts: researchFact, evidence }, plan, port)
  assert.equal(result.verdict.status, "fail")
  assert.deepEqual(result.verdict.unresolved, ["public_benefit"])
  assert.equal(result.verdict.checks.find((check) => check.cond === "public_benefit|eq|true")?.result, "unknown")
})

test("runner rejects tampered evidence bundles and invalid rules", async () => {
  const port = gatePort([], [])
  const tampered = { ...evidence, digest: canonicalDigest({ forged: true }) }
  await assert.rejects(() => runGate(rule, { facts: researchFact, evidence: tampered }, plan, port), CanonProofError)
  const invalidRule: Rule = { ...rule, all: [{ fact: "unknown_token", op: "present" }] }
  await assert.rejects(() => runGate(invalidRule, { facts: researchFact, evidence }, plan, port), CanonProofError)
  assert.equal(port.requests.length, 0)
})
