import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import {
  appraise,
  defineAppraisalPlan,
  defineGatePlan,
  defineSchema,
  resolveToken,
  verify,
  type Attempt,
  type Case,
  type GatePlan,
  type JudgeProfile,
  type LlmTokenDef,
  type Rule,
  type Standard,
} from "../src/index.js"

// Hand-authored normative vectors. Expected outcomes below are specification judgments,
// not snapshots produced by scripts/generate-fixtures.mjs. The generator is only used
// to supply the input transcripts and ratified declarations for these manual oracles.

function fixture(name: string): any {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url)), "utf8"))
}

test("normative Gate verdict table (independent of generated expectations)", () => {
  const table = {
    "complete-proof-pass": "pass",
    "missing-required-phase1": "unknown",
    "unresolved-required-phase1": "unknown",
    "optional-unresolved-blocks": "unknown",
    "optional-missing-is-closed-world-false": "fail",
    "settled-failure-outranks-optional-unresolved": "fail",
  } as const
  const data = fixture("gate-verdicts.json")
  assert.deepEqual(data.cases.map((entry: { name: string }) => entry.name).sort(), Object.keys(table).sort())
  for (const [name, status] of Object.entries(table)) {
    const entry = data.cases.find((candidate: { name: string }) => candidate.name === name)
    const rule = entry.rule as Rule
    const verdict = verify(rule, entry.case as Case)
    assert.equal(verdict.status, status, name)
    assert.match(verdict.ruleDigest, /^sha256:[0-9a-f]{64}$/)
    assert.match(verdict.caseDigest, /^sha256:[0-9a-f]{64}$/)
  }
})

test("normative token-resolution table (independent of generated expectations)", () => {
  const table = {
    "numeric-median-resolved": { status: "resolved", value: 9840 },
    "numeric-disagreement-tolerance-exceeded": { status: "unresolved", reason: "tolerance_exceeded" },
    "boolean-unanimous-resolved": { status: "resolved", value: true },
    "boolean-disagreement-tolerance-exceeded": { status: "unresolved", reason: "tolerance_exceeded" },
    "abstentions-insufficient-valid-readings": { status: "unresolved", reason: "insufficient_valid_readings" },
    "invalid-attempts-insufficient-valid-readings": { status: "unresolved", reason: "insufficient_valid_readings" },
    "model-version-drift": { status: "unresolved", reason: "instrument_drift" },
  } as const
  const data = fixture("token-resolutions.json")
  assert.deepEqual(data.cases.map((entry: { name: string }) => entry.name).sort(), Object.keys(table).sort())
  const schema = defineSchema(data.schema as LlmTokenDef[])
  const plan = defineGatePlan(schema, data.instruments as unknown as GatePlan["instruments"])
  for (const [name, expected] of Object.entries(table)) {
    const entry = data.cases.find((candidate: { name: string }) => candidate.name === name)
    const resolution = resolveToken(plan, entry.tokenId, data.evidenceDigest, entry.attempts as Attempt[])
    assert.equal(resolution.status, expected.status, name)
    if ("value" in expected) assert.equal(resolution.value, expected.value, name)
    if ("reason" in expected) assert.equal(resolution.reason, expected.reason, name)
  }
})

test("normative Appraisal table (independent of generated expectations)", () => {
  const table = {
    "stable-accept-pass": { status: "pass" },
    "stable-reject-fail": { status: "fail" },
    "high-variance-voids-accept": { status: "unknown", reason: "tolerance_exceeded" },
    "stable-indeterminate": { status: "unknown", reason: "indeterminate" },
    "insufficient-valid-readings-invalid-not-negative": { status: "unknown", reason: "insufficient_valid_readings" },
    "model-version-drift-instrument-drift": { status: "unknown", reason: "instrument_drift" },
  } as const
  const data = fixture("appraisal-reports.json")
  assert.deepEqual(data.cases.map((entry: { name: string }) => entry.name).sort(), Object.keys(table).sort())
  const plan = defineAppraisalPlan(data.standard as Standard, data.judges as JudgeProfile[])
  for (const [name, expected] of Object.entries(table)) {
    const entry = data.cases.find((candidate: { name: string }) => candidate.name === name)
    const report = appraise(plan, data.dossierDigest, entry.attempts as Attempt[])
    assert.equal(report.status, expected.status, name)
    if ("reason" in expected) assert.equal(report.reason, expected.reason, name)
    assert.match(report.reportDigest, /^sha256:[0-9a-f]{64}$/)
  }
})
