import test from "node:test"
import assert from "node:assert/strict"
import {
  CanonProofError,
  CanonProofValidationError,
  appraise,
  canonicalClone,
  canonicalDigest,
  canonicalize,
  createAppraisalRecord,
  createDossier,
  createEvidenceBundle,
  createGateRecord,
  defineAppraisalPlan,
  defineGatePlan,
  defineSchema,
  resolveToken,
  runAppraisal,
  runGate,
  validateAppraisalPlan,
  verifyAppraisalRecord,
  verifyAppraisalReport,
  verifyGateRecord,
  verifyGateResult,
  type LlmTokenDef,
  type Rule,
  type Standard,
} from "../src/index.js"
import { MODEL_VERSION, appraisalProfile, gateProfile, jsonOutput, scriptedPort } from "./helpers.js"

const flagToken: LlmTokenDef = {
  id: "flag",
  type: "boolean",
  source: "llm",
  question: "Is the flag set in the record?",
  evidence: ["note"],
  resolution: { id: "flag-unanimity", version: "1", samplesPerJudge: 2, minValid: 2, agreement: ["unanimous"] },
}
const schema = defineSchema([flagToken])
const gateJudge = gateProfile("gate-judge", flagToken)
const gatePlan = defineGatePlan(schema, { flag: [gateJudge] })
const evidence = createEvidenceBundle([
  { id: "note", kind: "note", content: "The flag is set. This sentence is not a conclusion of the rule." },
])
const gateRule: Rule = {
  id: "G-flag",
  version: "1",
  intent: "The flag must be set.",
  requires: ["flag"],
  all: [{ fact: "flag", op: "eq", value: true }],
  any: [],
  none: [],
}

function gatePort() {
  return scriptedPort(() => jsonOutput({ value: true, evidence: [{ partId: "note", quote: "flag is set" }] }))
}

async function validGateResult(rule: Rule = gateRule) {
  return runGate(rule, { id: "case-record", evidence }, gatePlan, gatePort())
}

const standard: Standard = {
  id: "S-quality",
  version: "1",
  intent: "Adequate explanations are clear and supported.",
  rubric: {
    dimension: "quality",
    scale: { type: "integer", min: 1, max: 5 },
    anchors: { "1": "Poor.", "3": "Adequate.", "5": "Excellent." },
    evidence: "required",
  },
  context: ["doc"],
  tolerance: {
    id: "quality-stability",
    version: "1",
    samplesPerJudge: 2,
    minValid: 2,
    stability: [{ stat: "range", op: "lte", value: 1 }],
    accept: [{ stat: "median", op: "gte", value: 4 }],
    reject: [{ stat: "median", op: "lte", value: 2 }],
  },
}
const appJudge = appraisalProfile("quality-judge")
const appraisalPlan = defineAppraisalPlan(standard, [appJudge])
const dossier = createDossier({
  id: "dossier-record",
  subject: "A clear explanation with a supporting reason.",
  context: [{ id: "doc", kind: "doc", content: "The explanation is excellent and well supported." }],
})

function appraisalPort() {
  return scriptedPort(() => jsonOutput({ value: 5, evidence: [{ partId: "doc", quote: "excellent" }] }))
}

async function validAppraisalReport() {
  return runAppraisal(appraisalPlan, dossier, appraisalPort())
}

function redigestRecord<T extends { digest: string }>(record: T): T {
  const copy = canonicalClone(record)
  const { digest: _old, ...body } = copy
  ;(copy as { digest: string }).digest = canonicalDigest(body)
  return copy
}

function redigestReport(record: ReturnType<typeof createAppraisalRecord>) {
  const copy = canonicalClone(record)
  const { reportDigest: _old, ...body } = copy.report
  ;(copy.report as { reportDigest: string }).reportDigest = canonicalDigest(body)
  return redigestRecord(copy)
}

test("strict Gate replay requires every planned slot exactly once and rejects malformed readings", async () => {
  const result = await validGateResult()
  const resolution = result.resolutions[0]
  assert.ok(resolution)
  const attempts = resolution.attempts
  const callerAttempts = canonicalClone(attempts)
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts.map((attempt) => attempt.sampleIndex), [0, 1])

  const canonical = resolveToken(gatePlan, "flag", evidence.digest, attempts)
  assert.equal(canonical.status, "resolved")
  assert.equal(canonicalize(resolveToken(gatePlan, "flag", evidence.digest, [...attempts].reverse())), canonicalize(canonical))
  resolveToken(gatePlan, "flag", evidence.digest, callerAttempts)
  assert.equal(Object.isFrozen(callerAttempts[0]), false, "pure replay must not freeze caller-owned attempts")

  const duplicate = [canonicalClone(attempts[0]!), canonicalClone(attempts[0]!)]
  assert.throws(() => resolveToken(gatePlan, "flag", evidence.digest, duplicate), (error: unknown) =>
    error instanceof CanonProofError && error.code === "MALFORMED_ATTEMPT" && error.message.includes("duplicate planned sample"))
  assert.throws(() => resolveToken(gatePlan, "flag", evidence.digest, attempts.slice(0, 1)), (error: unknown) =>
    error instanceof CanonProofError && error.code === "MALFORMED_ATTEMPT" && error.message.includes("Missing planned attempts"))
  assert.throws(() => resolveToken(gatePlan, "flag", evidence.digest, [...attempts, canonicalClone(attempts[0]!)]), CanonProofError)

  const badDigest = canonicalClone(attempts)
  ;(badDigest[0] as { rawDigest: string }).rawDigest = "not-a-digest"
  assert.throws(() => resolveToken(gatePlan, "flag", evidence.digest, badDigest), CanonProofError)
  const forgedRawDigest = canonicalClone(attempts)
  ;(forgedRawDigest[0] as { rawDigest: string }).rawDigest = canonicalDigest({ forged: "not the provider output" })
  assert.throws(() => resolveToken(gatePlan, "flag", evidence.digest, forgedRawDigest), /rawDigest does not match/)

  const extraField = canonicalClone(attempts)
  ;(extraField[0] as unknown as Record<string, unknown>).unexpected = true
  assert.throws(() => resolveToken(gatePlan, "flag", evidence.digest, extraField), CanonProofError)

  const badSeed = canonicalClone(attempts)
  ;(badSeed[1] as { seed: number }).seed = (badSeed[0] as { seed: number }).seed
  assert.throws(() => resolveToken(gatePlan, "flag", evidence.digest, badSeed), CanonProofError)

  const emptyEvidence = canonicalClone(attempts)
  ;(emptyEvidence[0] as { evidence: unknown[] }).evidence = []
  assert.throws(() => resolveToken(gatePlan, "flag", evidence.digest, emptyEvidence), CanonProofError)
})

test("strict appraisal replay rejects partial, duplicated, extra-field and off-scale records", async () => {
  const report = await validAppraisalReport()
  const attempts = report.attempts
  const callerAttempts = canonicalClone(attempts)
  assert.equal(canonicalize(appraise(appraisalPlan, dossier.digest, [...attempts].reverse())), canonicalize(report))
  appraise(appraisalPlan, dossier.digest, callerAttempts)
  assert.equal(Object.isFrozen(callerAttempts[0]), false, "pure replay must not freeze caller-owned attempts")

  const duplicate = [canonicalClone(attempts[0]!), canonicalClone(attempts[0]!)]
  assert.throws(() => appraise(appraisalPlan, dossier.digest, duplicate), (error: unknown) =>
    error instanceof CanonProofError && error.code === "MALFORMED_ATTEMPT" && error.message.includes("duplicate planned sample"))
  assert.throws(() => appraise(appraisalPlan, dossier.digest, attempts.slice(0, 1)), (error: unknown) =>
    error instanceof CanonProofError && error.message.includes("Missing planned attempts"))

  const missingEvidence = canonicalClone(attempts)
  ;(missingEvidence[0] as { evidence: unknown[] }).evidence = []
  assert.throws(() => appraise(appraisalPlan, dossier.digest, missingEvidence), CanonProofError)

  const offScale = canonicalClone(attempts)
  ;(offScale[0] as { value: number }).value = 9
  assert.throws(() => appraise(appraisalPlan, dossier.digest, offScale), CanonProofError)

  const extraField = canonicalClone(attempts)
  ;(extraField[0] as unknown as Record<string, unknown>).unexpected = true
  assert.throws(() => appraise(appraisalPlan, dossier.digest, extraField), CanonProofError)

  const forgedRawDigest = canonicalClone(attempts)
  forgedRawDigest[0]!.rawDigest = canonicalDigest({ forged: "not the provider output" })
  assert.throws(() => appraise(appraisalPlan, dossier.digest, forgedRawDigest), /rawDigest does not match/)
  const missingPreimage = canonicalClone(attempts)
  delete (missingPreimage[0] as { rawOutput?: unknown }).rawOutput
  assert.throws(() => appraise(appraisalPlan, dossier.digest, missingPreimage), /rawOutput is required/)
})

test("Gate archival record is self-contained, verified from first principles, and tamper-evident", async () => {
  const result = await validGateResult()
  assert.equal(result.verdict.status, "pass")
  assert.equal(result.verdict.ruleDigest, result.ruleDigest)
  assert.equal(result.verdict.evidenceDigest, evidence.digest)
  assert.match(result.verdict.caseDigest, /^sha256:[0-9a-f]{64}$/)
  assert.deepEqual(verifyGateRecord(createGateRecord(gateRule, gatePlan, result)), [])

  const record = createGateRecord(gateRule, gatePlan, result)
  assert.equal(Object.isFrozen(record.result), true)
  assert.equal(canonicalDigest(record.result), canonicalDigest(result))

  const flipped = canonicalClone(record)
  flipped.result.verdict.status = "fail"
  assert.ok(verifyGateRecord(flipped).some((issue) => issue.path === "record.digest"))

  const semantic = canonicalClone(record)
  semantic.result.verdict.status = "fail"
  assert.ok(verifyGateRecord(redigestRecord(semantic)).some((issue) => issue.path === "record.result.verdict"))

  const citation = canonicalClone(record)
  const firstAttempt = citation.result.resolutions[0]!.attempts[0]!
  if (!firstAttempt.valid) assert.fail("expected valid attempt")
  firstAttempt.evidence[0]!.quote = "words absent from the frozen evidence"
  assert.ok(
    verifyGateRecord(redigestRecord(citation)).some(
      (issue) => issue.path === "record.result.resolutions[0].attempts[0].evidence" && issue.message.includes("not present"),
    ),
  )

  const rawFidelity = canonicalClone(record)
  const rawAttempt = rawFidelity.result.resolutions[0]!.attempts[0]!
  if (!rawAttempt.valid) assert.fail("expected valid attempt")
  ;(rawAttempt as { rawOutput: unknown }).rawOutput = { value: true, evidence: [{ partId: "note", quote: "words not in evidence" }] }
  rawAttempt.rawDigest = canonicalDigest(rawAttempt.rawOutput)
  assert.ok(
    verifyGateRecord(redigestRecord(rawFidelity)).some(
      (issue) => issue.path === "record.result.resolutions[0].attempts[0].rawOutput" && issue.message.includes("valid reading"),
    ),
  )

  const externalFact = canonicalClone(record)
  externalFact.result.case.facts.injected = { status: "observed", value: true } as never
  assert.ok(verifyGateRecord(redigestRecord(externalFact)).some((issue) => issue.path.includes("result.case")))

  assert.throws(() => createGateRecord(gateRule, gatePlan, flipped.result), CanonProofValidationError)
  assert.ok(verifyGateResult(gateRule, gatePlan, flipped.result).length > 0)
})

test("Gate record verification catches an LLM fact that was not materialized from its resolution", async () => {
  const record = createGateRecord(gateRule, gatePlan, await validGateResult())
  const tampered = canonicalClone(record)
  ;(tampered.result.case.facts.flag as { value: boolean }).value = false
  const issues = verifyGateRecord(redigestRecord(tampered))
  assert.ok(issues.some((issue) => issue.path === "record.result.case"))
})

test("Gate records include missing-evidence decisions and mechanical-only verdicts", async () => {
  const absentPort = scriptedPort(() => {
    throw new Error("must not be called")
  })
  const noEvidence = await runGate(gateRule, { id: "case-no-evidence" }, gatePlan, absentPort)
  assert.equal(absentPort.requests.length, 0)
  assert.equal(noEvidence.verdict.status, "unknown")
  assert.equal(noEvidence.resolutions[0]?.reason, "missing_evidence")
  assert.deepEqual(verifyGateRecord(createGateRecord(gateRule, gatePlan, noEvidence)), [])

  const mechanicalSchema = defineSchema([{ id: "ready", type: "boolean" }])
  const mechanicalPlan = defineGatePlan(mechanicalSchema, {})
  const mechanicalRule: Rule = {
    id: "G-ready",
    version: "1",
    intent: "The subject must be ready.",
    requires: ["ready"],
    all: [{ fact: "ready", op: "eq", value: true }],
    any: [],
    none: [],
  }
  const mechanical = await runGate(
    mechanicalRule,
    { id: "case-mechanical", facts: { ready: { status: "observed", value: true } } },
    mechanicalPlan,
    absentPort,
  )
  assert.equal(mechanical.verdict.status, "pass")
  assert.equal(mechanical.resolutions.length, 0)
  assert.equal(mechanical.verdict.ruleDigest, mechanical.ruleDigest)
  assert.deepEqual(verifyGateRecord(createGateRecord(mechanicalRule, mechanicalPlan, mechanical)), [])

  const wrongType = canonicalClone(mechanical)
  ;(wrongType.case.facts.ready as { value: unknown }).value = "true"
  const wrongRecord = canonicalClone(createGateRecord(mechanicalRule, mechanicalPlan, mechanical))
  wrongRecord.result.case.facts.ready = { status: "observed", value: "true" }
  assert.ok(verifyGateResult(mechanicalRule, mechanicalPlan, wrongType).some((issue) => issue.message.includes("does not match token")))
  assert.ok(verifyGateRecord(redigestRecord(wrongRecord)).length > 0)
})

test("records verify when runner-preserved raw outputs record parse failures or model drift", async () => {
  const malformed = await runGate(
    gateRule,
    { id: "case-malformed", evidence },
    gatePlan,
    scriptedPort(() => ({ output: "not a JSON object", actualModelVersion: MODEL_VERSION })),
  )
  assert.equal(malformed.verdict.status, "unknown")
  const rejected = malformed.resolutions[0]?.attempts ?? []
  assert.equal(rejected.length, 2)
  assert.equal(rejected.every((attempt) => !attempt.valid && attempt.failure === "malformed_output"), true)
  assert.equal(rejected.every((attempt) => attempt.rawOutput === "not a JSON object" && attempt.rawDigest === canonicalDigest(attempt.rawOutput)), true)
  assert.deepEqual(verifyGateRecord(createGateRecord(gateRule, gatePlan, malformed)), [])

  const driftedPort = scriptedPort(() => ({
    output: JSON.stringify({ value: true, evidence: [{ partId: "note", quote: "flag is set" }] }),
    actualModelVersion: "model-x@future",
  }))
  const drifted = await runGate(gateRule, { id: "case-drift", evidence }, gatePlan, driftedPort)
  assert.equal(drifted.resolutions[0]?.reason, "instrument_drift")
  const driftAttempts = drifted.resolutions[0]?.attempts ?? []
  assert.equal(driftAttempts.every((attempt) => !attempt.valid && attempt.failure === "version_drift" && attempt.rawOutput !== undefined), true)
  assert.deepEqual(verifyGateRecord(createGateRecord(gateRule, gatePlan, drifted)), [])

  const malformedAppraisal = await runAppraisal(appraisalPlan, dossier, scriptedPort(() => ({
    output: JSON.stringify({ value: 9, evidence: [{ partId: "doc", quote: "excellent" }] }),
    actualModelVersion: MODEL_VERSION,
  })))
  assert.equal(malformedAppraisal.status, "unknown")
  assert.equal(malformedAppraisal.attempts.every((attempt) => !attempt.valid && attempt.failure === "schema_violation"), true)
  assert.deepEqual(verifyAppraisalRecord(createAppraisalRecord(appraisalPlan, dossier, malformedAppraisal)), [])

  const objectPort = scriptedPort(() => ({
    output: { value: 5, evidence: [{ partId: "doc", quote: "excellent" }], notJson: undefined },
    actualModelVersion: MODEL_VERSION,
  }))
  const objectReport = await runAppraisal(appraisalPlan, dossier, objectPort)
  assert.equal(objectReport.status, "pass")
  const objectAttempt = objectReport.attempts[0]!
  assert.deepEqual(objectAttempt.rawOutput, { value: 5, evidence: [{ partId: "doc", quote: "excellent" }] })
  assert.equal(objectAttempt.rawDigest, canonicalDigest(objectAttempt.rawOutput))
  assert.deepEqual(verifyAppraisalRecord(createAppraisalRecord(appraisalPlan, dossier, objectReport)), [])

  const driftedAppraisal = await runAppraisal(appraisalPlan, dossier, scriptedPort(() => ({
    output: JSON.stringify({ value: 5, evidence: [{ partId: "doc", quote: "excellent" }] }),
    actualModelVersion: "model-x@future",
  })))
  assert.equal(driftedAppraisal.status, "unknown")
  assert.equal(driftedAppraisal.reason, "instrument_drift")
  assert.equal(driftedAppraisal.attempts.every((attempt) => !attempt.valid && attempt.failure === "version_drift" && attempt.rawOutput !== undefined), true)
  assert.deepEqual(verifyAppraisalRecord(createAppraisalRecord(appraisalPlan, dossier, driftedAppraisal)), [])
})

test("Appraisal archival record verifies grounding, report digest and full recomputation", async () => {
  const report = await validAppraisalReport()
  assert.equal(report.status, "pass")
  assert.match(report.reportDigest, /^sha256:[0-9a-f]{64}$/)
  const record = createAppraisalRecord(appraisalPlan, dossier, report)
  assert.deepEqual(verifyAppraisalRecord(record), [])
  assert.deepEqual(verifyAppraisalReport(appraisalPlan, dossier, report), [])

  const citation = canonicalClone(record)
  const attempt = citation.report.attempts[0]!
  if (!attempt.valid) assert.fail("expected valid attempt")
  attempt.evidence[0]!.quote = "not in the dossier"
  const redesigned = redigestReport(citation)
  assert.ok(
    verifyAppraisalRecord(redesigned).some(
      (issue) => issue.path === "record.report.attempts[0].evidence" && issue.message.includes("not present"),
    ),
  )

  const changedGrade = canonicalClone(record)
  ;(changedGrade.report.attempts[0] as { value: number }).value = 4
  changedGrade.report.summary.byProfile["quality-judge"]!.values[0] = 4
  assert.ok(verifyAppraisalRecord(redigestReport(changedGrade as never)).length > 0)

  const changedRaw = canonicalClone(record)
  const rawAttempt = changedRaw.report.attempts[0]!
  ;(rawAttempt as { rawOutput: unknown }).rawOutput = { value: 4, evidence: [{ partId: "$subject", quote: "clear" }] }
  assert.throws(() => appraise(appraisalPlan, dossier.digest, changedRaw.report.attempts), /rawDigest does not match/)
  assert.ok(verifyAppraisalRecord(redigestReport(changedRaw as never)).some((issue) => issue.message.includes("rawDigest")))

  const staleDigest = canonicalClone(record)
  staleDigest.report.attempts[0]!.rawDigest = "sha256:" + "0".repeat(64)
  const rawDigestIssues = verifyAppraisalRecord(staleDigest as never)
  assert.ok(rawDigestIssues.some((issue) => issue.path === "record.digest"))
  assert.ok(rawDigestIssues.some((issue) => issue.path === "record.report.reportDigest"))
})

test("Appraisal records include missing-context unknown reports without inventing attempts", async () => {
  const emptyDossier = createDossier({ id: "dossier-empty", subject: "Subject", context: [] })
  const report = await runAppraisal(appraisalPlan, emptyDossier, scriptedPort(() => {
    throw new Error("must not be called")
  }))
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "missing_context")
  assert.equal(report.attempts.length, 0)
  assert.match(report.reportDigest, /^sha256:[0-9a-f]{64}$/)
  const record = createAppraisalRecord(appraisalPlan, emptyDossier, report)
  assert.deepEqual(verifyAppraisalRecord(record), [])
})

test("runner rejects tampered compiled plans before any instrument call", async () => {
  const port = gatePort()
  const tamperedGate = canonicalClone(gatePlan)
  ;(tamperedGate.instruments.flag![0] as { modelVersion: string }).modelVersion = "other-model"
  await assert.rejects(() => runGate(gateRule, { evidence }, tamperedGate, port), (error: unknown) =>
    error instanceof CanonProofError && error.code === "INVALID_PLAN")
  assert.equal(port.requests.length, 0)
  assert.ok(Array.isArray(validateAppraisalPlan({ ...appraisalPlan, digest: "sha256:forged" })))

  const appPort = appraisalPort()
  const tamperedPlan = canonicalClone(appraisalPlan)
  ;(tamperedPlan.standard.tolerance as { samplesPerJudge: number }).samplesPerJudge = 99
  await assert.rejects(() => runAppraisal(tamperedPlan, dossier, appPort), (error: unknown) =>
    error instanceof CanonProofError && error.code === "INVALID_PLAN")
  assert.equal(appPort.requests.length, 0)
})
