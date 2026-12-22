import test from "node:test"
import assert from "node:assert/strict"
import {
  appraise,
  canonicalize,
  defineAppraisalPlan,
  defineStandard,
  type AppraisalPlan,
  type Standard,
} from "../src/index.js"
import {
  appraisalProfile,
  appraisalReading,
  invalidAppraisalAttempt,
} from "./helpers.js"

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
const dossierDigest = "sha256:test-dossier"

function readings(values: number[], p = profile) {
  return values.map((value, sampleIndex) =>
    appraisalReading(standard.id, standard.version, dossierDigest, value, { sampleIndex, profile: p }),
  )
}

test("stable acceptance yields pass with distribution, per-judge breakdown and tolerance checks", () => {
  const report = appraise(plan, dossierDigest, readings([4, 4, 5, 4, 5]))
  assert.equal(report.status, "pass")
  assert.equal(report.reason, undefined)
  assert.equal(report.summary.validReadings, 5)
  assert.equal(report.summary.invalidAttempts, 0)
  assert.equal(report.summary.statistics.median, 4)
  assert.equal(report.summary.statistics.range, 1)
  assert.equal(report.summary.statistics.mean, 4.4)
  assert.deepEqual(report.summary.distribution, [
    { value: 4, count: 3 },
    { value: 5, count: 2 },
  ])
  assert.deepEqual(report.summary.byProfile["clarity-judge"]?.values, [4, 4, 5, 4, 5])
  assert.deepEqual(report.checks.map((check) => [check.group, check.cond, check.result]), [
    ["stability", "range|lte|2", true],
    ["accept", "median|gte|4", true],
    ["reject", "median|lte|2", false],
  ])
  assert.equal(report.panel[0]?.profileId, "clarity-judge")
  assert.equal(Object.isFrozen(report), true)
})

test("stable rejection yields fail only when accept does not hold and reject does", () => {
  const report = appraise(plan, dossierDigest, readings([1, 2, 2, 2, 1]))
  assert.equal(report.status, "fail")
  assert.equal(report.summary.statistics.median, 2)
  assert.equal(report.checks.find((check) => check.group === "accept")?.result, false)
  assert.equal(report.checks.find((check) => check.group === "reject")?.result, true)
})

test("instability voids the determination even when the median would accept", () => {
  const report = appraise(plan, dossierDigest, readings([1, 1, 5, 5, 5]))
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "tolerance_exceeded")
  assert.equal(report.summary.statistics.median, 5)
  assert.equal(report.summary.statistics.range, 4)
  assert.equal(report.checks.find((check) => check.group === "stability")?.result, false)
  // The report still shows that the accept predicate happened to hold; it cannot decide while unstable.
  assert.equal(report.checks.find((check) => check.group === "accept")?.result, true)
  assert.equal(report.checks.find((check) => check.group === "reject")?.result, false)
})

test("stable readings that satisfy neither accept nor reject are unknown/indeterminate", () => {
  const report = appraise(plan, dossierDigest, readings([3, 3, 3, 3, 3]))
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "indeterminate")
  assert.equal(report.checks.every((check) => check.group === "stability" || check.group === "accept" || check.group === "reject"), true)
  assert.equal(report.checks.find((check) => check.group === "accept")?.result, false)
  assert.equal(report.checks.find((check) => check.group === "reject")?.result, false)
})

test("overlapping accept and reject predicates yield indeterminate, never an arbitrary tie-break", () => {
  const overlapping: Standard = {
    ...standard,
    tolerance: {
      ...standard.tolerance,
      id: "overlap",
      accept: [{ stat: "median", op: "gte", value: 3 }],
      reject: [{ stat: "median", op: "lte", value: 3 }],
    },
  }
  const overlapPlan: AppraisalPlan = defineAppraisalPlan(overlapping, [profile])
  const report = appraise(overlapPlan, dossierDigest, readings([3, 3, 3, 3, 3]))
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "indeterminate")
  assert.equal(report.checks.find((check) => check.group === "accept")?.result, true)
  assert.equal(report.checks.find((check) => check.group === "reject")?.result, true)
})

test("insufficient valid readings are unknown; invalid attempts are never negative grades", () => {
  const attempts = [
    ...readings([1, 1, 1]),
    invalidAppraisalAttempt(standard.id, standard.version, dossierDigest, "refused", { sampleIndex: 3, profile }),
    invalidAppraisalAttempt(standard.id, standard.version, dossierDigest, "timeout", { sampleIndex: 4, profile }),
  ]
  const report = appraise(plan, dossierDigest, attempts)
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "insufficient_valid_readings")
  assert.deepEqual(report.checks, [])
  assert.equal(report.summary.validReadings, 3)
  assert.equal(report.summary.invalidAttempts, 2)
  assert.equal(report.summary.statistics.median, 1)
  assert.equal(report.summary.byProfile["clarity-judge"]?.invalidAttempts, 2)
  assert.equal(report.attempts.length, 5)
})

test("invalid attempts are excluded from statistics even when enough valid readings exist", () => {
  const attempts = [
    ...readings([4, 4, 4, 5]),
    invalidAppraisalAttempt(standard.id, standard.version, dossierDigest, "schema_violation", { sampleIndex: 4, profile }),
  ]
  const report = appraise(plan, dossierDigest, attempts)
  assert.equal(report.status, "pass")
  assert.equal(report.summary.validReadings, 4)
  assert.equal(report.summary.invalidAttempts, 1)
  assert.equal(report.summary.statistics.mean, 4.25)
  assert.equal(report.summary.statistics.range, 1)
})

test("model-version drift is recorded and yields instrument_drift when it prevents the minimum valid count", () => {
  const drifted = readings([1, 1, 1, 1, 1]).map((reading) => ({ ...reading, actualModelVersion: "model-x@2026-02-01" }))
  const report = appraise(plan, dossierDigest, drifted)
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "instrument_drift")
  assert.equal(report.summary.validReadings, 0)
  assert.equal(report.summary.invalidAttempts, 5)
  assert.equal(
    report.attempts.every(
      (attempt) => attempt.valid === false && attempt.failure === "version_drift" && attempt.actualModelVersion === "model-x@2026-02-01",
    ),
    true,
  )

  const partly = [
    ...readings([4, 4, 4, 4]),
    { ...appraisalReading(standard.id, standard.version, dossierDigest, 1, { sampleIndex: 4, profile }), actualModelVersion: "model-x@2026-02-01" },
  ]
  const enough = appraise(plan, dossierDigest, partly)
  assert.equal(enough.status, "pass")
  assert.equal(enough.summary.validReadings, 4)
  assert.equal(enough.summary.invalidAttempts, 1)
  assert.equal(enough.attempts[4]?.valid, false)
  if (enough.attempts[4]?.valid === false) {
    assert.equal(enough.attempts[4].failure, "version_drift")
    assert.equal(enough.attempts[4].actualModelVersion, "model-x@2026-02-01")
  }
})

test("every planned judge profile must contribute valid readings; one judge cannot silently replace a failed panel member", () => {
  const secondJudge = appraisalProfile("clarity-judge-b")
  const panelStandard: Standard = {
    ...standard,
    tolerance: { ...standard.tolerance, id: "panel-tolerance", samplesPerJudge: 2, minValid: 2 },
  }
  const panelPlan = defineAppraisalPlan(panelStandard, [profile, secondJudge])
  const attempts = [
    appraisalReading(standard.id, standard.version, dossierDigest, 4, { sampleIndex: 0, profile }),
    appraisalReading(standard.id, standard.version, dossierDigest, 4, { sampleIndex: 1, profile }),
    invalidAppraisalAttempt(standard.id, standard.version, dossierDigest, "refused", { sampleIndex: 0, profile: secondJudge }),
    invalidAppraisalAttempt(standard.id, standard.version, dossierDigest, "timeout", { sampleIndex: 1, profile: secondJudge }),
  ]
  const report = appraise(panelPlan, dossierDigest, attempts)
  assert.equal(report.status, "unknown")
  assert.equal(report.reason, "insufficient_valid_readings")
  assert.equal(report.summary.validReadings, 2)
  assert.equal(report.summary.byProfile["clarity-judge"]?.validReadings, 2)
  assert.equal(report.summary.byProfile["clarity-judge-b"]?.validReadings, 0)
  assert.equal(report.summary.byProfile["clarity-judge-b"]?.invalidAttempts, 2)

  const stricter: Standard = {
    ...standard,
    tolerance: { ...standard.tolerance, id: "stricter-per-judge", samplesPerJudge: 2, minValid: 2, minValidPerJudge: 2 },
  }
  const strictPlan = defineAppraisalPlan(stricter, [profile, secondJudge])
  const oneShort = [
    ...attempts.slice(0, 2),
    appraisalReading(standard.id, standard.version, dossierDigest, 4, { sampleIndex: 0, profile: secondJudge }),
    invalidAppraisalAttempt(standard.id, standard.version, dossierDigest, "refused", { sampleIndex: 1, profile: secondJudge }),
  ]
  const strictReport = appraise(strictPlan, dossierDigest, oneShort)
  assert.equal(strictReport.status, "unknown")
  assert.equal(strictReport.reason, "insufficient_valid_readings")
  assert.equal(strictReport.summary.byProfile["clarity-judge-b"]?.validReadings, 1)
})

test("appraisal recomputation is deterministic and canonical", () => {
  const attempts = readings([4, 5, 4, 4, 5])
  const first = appraise(plan, dossierDigest, attempts)
  const second = appraise(plan, dossierDigest, attempts)
  assert.equal(canonicalize(first), canonicalize(second))
  assert.equal(first.planDigest, plan.digest)
  assert.equal(first.standardDigest, plan.standardDigest)
  assert.equal(first.toleranceId, "clarity-tolerance")
  const defined = defineStandard(standard)
  assert.equal(Object.isFrozen(defined.rubric.anchors), true)
})
