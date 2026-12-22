import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import {
  appraise,
  canonicalDigest,
  canonicalize,
  defineAppraisalPlan,
  defineGatePlan,
  defineSchema,
  resolveToken,
  verify,
  type AppraisalReport,
  type Attempt,
  type Case,
  type GatePlan,
  type JudgeProfile,
  type Rule,
  type Standard,
  type TokenDef,
  type TokenResolution,
  type Verdict,
} from "../src/index.js"

function fixture<T>(name: string): T {
  return JSON.parse(readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url)), "utf8")) as T
}

function assertConforms(actual: unknown, expected: unknown, expectedDigest: string): void {
  assert.equal(canonicalDigest(expected), expectedDigest, "stored expected output must match its canonical digest")
  assert.equal(canonicalDigest(actual), expectedDigest)
  assert.equal(canonicalize(actual), canonicalize(expected))
}

test("conformance fixture: Gate verdicts recomputed from rules and completed cases", () => {
  const data = fixture<{
    fixtureVersion: string
    cases: { name: string; rule: Rule; case: Case; expected: Verdict; expectedDigest: string }[]
  }>("gate-verdicts.json")
  assert.equal(data.fixtureVersion, "1")
  assert.equal(data.cases.length, 6)
  for (const entry of data.cases) {
    assertConforms(verify(entry.rule, entry.case), entry.expected, entry.expectedDigest)
  }
})

test("conformance fixture: token resolutions recomputed from recorded attempts", () => {
  const data = fixture<{
    fixtureVersion: string
    schema: TokenDef[]
    instruments: Record<string, JudgeProfile[]>
    evidenceDigest: string
    cases: { name: string; tokenId: string; attempts: Attempt[]; expected: TokenResolution; expectedDigest: string }[]
  }>("token-resolutions.json")
  assert.equal(data.fixtureVersion, "1")
  const schema = defineSchema(data.schema)
  const plan: GatePlan = defineGatePlan(schema, data.instruments)
  assert.equal(data.cases.length, 7)
  for (const entry of data.cases) {
    assertConforms(resolveToken(plan, entry.tokenId, data.evidenceDigest, entry.attempts), entry.expected, entry.expectedDigest)
  }
})

test("conformance fixture: Appraisal reports recomputed from recorded attempts", () => {
  const data = fixture<{
    fixtureVersion: string
    standard: Standard
    judges: JudgeProfile[]
    dossierDigest: string
    cases: { name: string; attempts: Attempt[]; expected: AppraisalReport; expectedDigest: string }[]
  }>("appraisal-reports.json")
  assert.equal(data.fixtureVersion, "1")
  const plan = defineAppraisalPlan(data.standard, data.judges)
  assert.equal(data.cases.length, 6)
  for (const entry of data.cases) {
    assertConforms(appraise(plan, data.dossierDigest, entry.attempts), entry.expected, entry.expectedDigest)
  }
})
