import test from "node:test"
import assert from "node:assert/strict"
import {
  CanonProofError,
  JudgeRefusalError,
  canonicalize,
  createDossier,
  defineAppraisalPlan,
  runAppraisal,
  type JudgeRequest,
  type JudgeResponse,
  type Standard,
} from "../src/index.js"
import { MODEL_VERSION, appraisalProfile, scriptedPort } from "./helpers.js"

const standard: Standard = {
  id: "S-1",
  version: "1",
  intent: "A published rationale explains why the action was taken in terms a member can follow.",
  rubric: {
    dimension: "clarity",
    scale: { type: "integer", min: 1, max: 5 },
    anchors: {
      "1": "Opaque; no reason stated.",
      "3": "Main reason stated; some terms unexplained.",
      "5": "Reason, supporting evidence, and stated limits are all clear to a member.",
    },
    evidence: "required",
  },
  context: ["rationale_text"],
  tolerance: {
    id: "clarity-tolerance",
    version: "1",
    samplesPerJudge: 5,
    minValid: 4,
    stability: [{ stat: "range", op: "lte", value: 2 }],
    accept: [{ stat: "median", op: "gte", value: 4 }],
    reject: [{ stat: "median", op: "lte", value: 2 }],
  },
}

const profile = appraisalProfile("clarity-judge")
const plan = defineAppraisalPlan(standard, [profile])

const dossier = createDossier({
  id: "dossier-1",
  subject: "We publish the dataset because it benefits the public; our reasoning is clear.",
  context: [
    {
      id: "rationale",
      kind: "rationale_text",
      content: "The rationale states the public benefit, the evidence relied on, and the limits of the release.",
    },
  ],
})

type Reply = number | { raw: unknown; actualModelVersion?: string } | Error

function appraisalPort(replies: Reply[]) {
  return scriptedPort((request: JudgeRequest): JudgeResponse => {
    assert.equal(request.kind, "appraisal")
    if (request.kind !== "appraisal") throw new Error("unreachable")
    const reply = replies[request.sampleIndex]
    if (reply instanceof Error) throw reply
    if (typeof reply === "object" && reply !== null) {
      return {
        output: reply.raw,
        ...(reply.actualModelVersion !== undefined ? { actualModelVersion: reply.actualModelVersion } : {}),
      }
    }
    const value = reply as number
    const evidence = request.sampleIndex % 2 === 0
      ? [{ partId: "$subject", quote: "clear" }]
      : [{ partId: "rationale", quote: "public benefit" }]
    const payload = JSON.stringify({ value, evidence })
    return {
      output: request.sampleIndex === 0 ? `\`\`\`json\n${payload}\n\`\`\`` : payload,
      actualModelVersion: MODEL_VERSION,
    }
  })
}

test("runAppraisal samples every profile, records grounded readings, and returns a deterministic pass report", async () => {
  const port = appraisalPort([4, 4, 5, 4, 5])
  const report = await runAppraisal(plan, dossier, port)
  assert.equal(report.status, "pass")
  assert.equal(report.dossierDigest, dossier.digest)
  assert.equal(report.attempts.length, 5)
  assert.equal(port.requests.length, 5)
  assert.equal(port.requests.every((request) => request.kind === "appraisal"), true)
  for (const request of port.requests) {
    if (request.kind !== "appraisal") continue
    assert.equal(request.standard.id, standard.id)
    assert.equal(request.dossier.digest, dossier.digest)
    assert.equal(request.profile.id, profile.id)
  }
  const first = report.attempts[0]
  assert.equal(first?.valid, true)
  if (first?.valid && first.targetKind === "appraisal") {
    assert.equal(first.value, 4)
    assert.equal(first.judgeProfileId, "clarity-judge")
    assert.equal(first.actualModelVersion, MODEL_VERSION)
    assert.deepEqual(first.evidence, [{ partId: "$subject", quote: "clear" }])
    assert.match(first.rawDigest, /^sha256:/)
  }
  const second = report.attempts[1]
  if (second?.valid && second.targetKind === "appraisal") {
    assert.deepEqual(second.evidence, [{ partId: "rationale", quote: "public benefit" }])
  } else {
    assert.fail("second attempt should be a valid reading")
  }
  assert.equal(Object.isFrozen(report), true)

  const again = await runAppraisal(plan, dossier, appraisalPort([4, 4, 5, 4, 5]))
  assert.equal(canonicalize(report), canonicalize(again))
})

test("missing required context yields missing_context without calling any judge", async () => {
  const noContext = createDossier({ id: "dossier-2", subject: dossier.subject.content, context: [] })
  const port = appraisalPort([])
  const report = await runAppraisal(plan, noContext, port)
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "missing_context")
  assert.deepEqual(report.missingContext, ["rationale_text"])
  assert.deepEqual(report.attempts, [])
  assert.deepEqual(report.checks, [])
  assert.equal(report.summary.validReadings, 0)
  assert.equal(report.dossierDigest, noContext.digest)
  assert.equal(port.requests.length, 0)
})

test("refusals, malformed JSON, off-scale grades and ungrounded citations become recorded invalid attempts", async () => {
  const port = appraisalPort([
    4,
    new JudgeRefusalError("I cannot grade this"),
    { raw: "not json at all" },
    { raw: { value: 9, evidence: [{ partId: "$subject", quote: "clear" }] } },
    { raw: { value: 4, evidence: [{ partId: "$subject", quote: "text that does not occur" }] } },
  ])
  const report = await runAppraisal(plan, dossier, port)
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "insufficient_valid_readings")
  assert.equal(report.summary.validReadings, 1)
  assert.equal(report.summary.invalidAttempts, 4)
  assert.deepEqual(report.attempts.map((attempt) => attempt.valid ? "valid" : attempt.failure), [
    "valid",
    "refused",
    "malformed_output",
    "schema_violation",
    "ungrounded_citation",
  ])
  assert.deepEqual(report.checks, [])
})

test("required evidence missing is an invalid attempt, not a low grade", async () => {
  const port = appraisalPort([
    { raw: { value: 4, evidence: [] } },
    { raw: { value: 4, evidence: [] } },
    { raw: { value: 4, evidence: [] } },
    { raw: { value: 4, evidence: [] } },
    { raw: { value: 4, evidence: [] } },
  ])
  const report = await runAppraisal(plan, dossier, port)
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "insufficient_valid_readings")
  assert.equal(report.summary.validReadings, 0)
  assert.equal(report.summary.invalidAttempts, 5)
  assert.deepEqual(report.attempts.map((attempt) => attempt.valid ? "valid" : attempt.failure), [
    "evidence_missing",
    "evidence_missing",
    "evidence_missing",
    "evidence_missing",
    "evidence_missing",
  ])
})

test("provider drift becomes version_drift invalid attempts and instrument_drift when it prevents a determination", async () => {
  const port = appraisalPort([
    { raw: { value: 5, evidence: [{ partId: "$subject", quote: "clear" }] }, actualModelVersion: "model-x@2026-02-01" },
    { raw: { value: 5, evidence: [{ partId: "$subject", quote: "clear" }] }, actualModelVersion: "model-x@2026-02-01" },
    { raw: { value: 5, evidence: [{ partId: "$subject", quote: "clear" }] }, actualModelVersion: "model-x@2026-02-01" },
    { raw: { value: 5, evidence: [{ partId: "$subject", quote: "clear" }] }, actualModelVersion: "model-x@2026-02-01" },
    { raw: { value: 5, evidence: [{ partId: "$subject", quote: "clear" }] }, actualModelVersion: "model-x@2026-02-01" },
  ])
  const report = await runAppraisal(plan, dossier, port)
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "instrument_drift")
  assert.equal(report.summary.validReadings, 0)
  assert.equal(report.summary.invalidAttempts, 5)
  assert.deepEqual(report.attempts.map((attempt) => attempt.valid ? "valid" : attempt.failure), [
    "version_drift",
    "version_drift",
    "version_drift",
    "version_drift",
    "version_drift",
  ])
  assert.equal(report.attempts.every((attempt) => attempt.actualModelVersion === "model-x@2026-02-01"), true)
})

test("optional evidence rubric accepts readings with no citations", async () => {
  const optionalStandard: Standard = {
    ...standard,
    rubric: { ...standard.rubric, evidence: "optional" },
    tolerance: { ...standard.tolerance, id: "optional-evidence" },
  }
  const optionalPlan = defineAppraisalPlan(optionalStandard, [profile])
  const port = scriptedPort(() => ({
    output: JSON.stringify({ value: 4, evidence: [] }),
    actualModelVersion: MODEL_VERSION,
  }))
  const report = await runAppraisal(optionalPlan, dossier, port)
  assert.equal(report.status, "pass")
  assert.equal(report.summary.validReadings, 5)
})

test("runAppraisal rejects a tampered dossier digest before any judge call", async () => {
  const tampered = { ...dossier, digest: "sha256:forged" }
  const port = appraisalPort([])
  await assert.rejects(() => runAppraisal(plan, tampered, port), CanonProofError)
  assert.equal(port.requests.length, 0)
})
