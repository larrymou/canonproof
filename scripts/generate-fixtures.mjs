// Regenerates the shipped conformance fixtures from the built implementation.
// Run with: npm run build && node scripts/generate-fixtures.mjs
import { mkdirSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join } from "node:path"
import {
  APPRAISAL_PROMPT_ID,
  APPRAISAL_PROMPT_VERSION,
  APPRAISAL_OUTPUT_SCHEMA_REF,
  APPRAISAL_PARSER_REF,
  GATE_TOKEN_PROMPT_ID,
  GATE_TOKEN_PROMPT_VERSION,
  GATE_TOKEN_PARSER_REF,
  appraise,
  canonicalDigest,
  deriveSampleSeed,
  defineAppraisalPlan,
  defineGatePlan,
  defineSchema,
  gateTokenOutputSchemaRef,
  resolveToken,
  templatePromptDigest,
  verify,
} from "../dist/src/index.js"

const here = dirname(fileURLToPath(import.meta.url))
const outDir = join(here, "..", "fixtures")
mkdirSync(outDir, { recursive: true })

const MODEL_VERSION = "model-x@2026-01-01"
const profile = (id, promptId, promptVersion, outputSchema, parser) => ({
  id,
  version: "1",
  kind: "model",
  model: "model-x",
  modelVersion: MODEL_VERSION,
  promptId,
  promptDigest: templatePromptDigest(promptId, promptVersion),
  params: { temperature: 0, seed: 17 },
  outputSchema,
  parser,
})

function stored(value) {
  return { expected: JSON.parse(JSON.stringify(value)), expectedDigest: canonicalDigest(value) }
}

function write(name, value) {
  writeFileSync(join(outDir, name), `${JSON.stringify(value, null, 2)}\n`, "utf8")
}

// ---------------------------------------------------------------------------
// Gate verdicts
// ---------------------------------------------------------------------------
const verdictRule = {
  id: "G-1",
  version: "1",
  intent: "A record is ready when A is true, N is at most 100, and B is true rather than false.",
  requires: ["a", "n"],
  optional: ["b"],
  all: [
    { fact: "a", op: "eq", value: true },
    { fact: "n", op: "lte", value: 100 },
  ],
  any: [[{ fact: "b", op: "eq", value: true }]],
  none: [{ fact: "b", op: "eq", value: false }],
}
const obs = (value) => ({ status: "observed", value })
const verdictCases = [
  {
    name: "complete-proof-pass",
    case: { id: "verdict-pass", facts: { a: obs(true), n: obs(50), b: obs(true) } },
  },
  {
    name: "missing-required-phase1",
    case: { id: "verdict-missing", facts: { a: obs(true), b: obs(true) } },
  },
  {
    name: "unresolved-required-phase1",
    case: { id: "verdict-unresolved-required", facts: { a: obs(false), n: { status: "unresolved" }, b: obs(true) } },
  },
  {
    name: "optional-unresolved-blocks",
    case: { id: "verdict-unresolved-optional", facts: { a: obs(true), n: obs(50), b: { status: "unresolved" } } },
  },
  {
    name: "optional-missing-is-closed-world-false",
    case: { id: "verdict-missing-optional", facts: { a: obs(true), n: obs(50) } },
  },
  {
    name: "settled-failure-outranks-optional-unresolved",
    case: { id: "verdict-fail-precedence", facts: { a: obs(true), n: obs(150), b: { status: "unresolved" } } },
  },
]
write("gate-verdicts.json", {
  fixtureVersion: "1",
  description: "Pure Gate verdicts recomputed by verify(rule, case).",
  cases: verdictCases.map(({ name, case: caseRecord }) => ({
    name,
    rule: verdictRule,
    case: caseRecord,
    ...stored(verify(verdictRule, caseRecord)),
  })),
})

// ---------------------------------------------------------------------------
// Token resolutions
// ---------------------------------------------------------------------------
const amountToken = {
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
const benefitToken = {
  id: "public_benefit",
  type: "boolean",
  source: "llm",
  question: "Does the summary state a public benefit?",
  evidence: ["summary"],
  resolution: { id: "benefit-unanimity", version: "1", samplesPerJudge: 3, minValid: 3, agreement: ["unanimous"] },
}
const tokenSchema = defineSchema([amountToken, benefitToken])
const amountReader = profile(
  "amount-reader",
  GATE_TOKEN_PROMPT_ID,
  GATE_TOKEN_PROMPT_VERSION,
  gateTokenOutputSchemaRef(amountToken),
  GATE_TOKEN_PARSER_REF,
)
const benefitReader = profile(
  "benefit-reader",
  GATE_TOKEN_PROMPT_ID,
  GATE_TOKEN_PROMPT_VERSION,
  gateTokenOutputSchemaRef(benefitToken),
  GATE_TOKEN_PARSER_REF,
)
const gatePlan = defineGatePlan(tokenSchema, { requested_amount: [amountReader], public_benefit: [benefitReader] })
const evidenceDigest = canonicalDigest({ fixture: "evidence-bundle" })

function tokenReading(tokenId, value, sampleIndex, reader, actualModelVersion = MODEL_VERSION) {
  const evidence =
    value === null
      ? []
      : tokenId === "requested_amount"
        ? [{ partId: "budget", quote: String(value) }]
        : [{ partId: "summary", quote: "benefits the public" }]
  const rawOutput = { value, evidence }
  return {
    targetKind: "gate_token",
    tokenId,
    schemaDigest: tokenSchema.digest,
    evidenceDigest,
    judgeProfileId: reader.id,
    judgeProfileVersion: reader.version,
    actualModelVersion,
    sampleIndex,
    seed: deriveSampleSeed(reader, sampleIndex),
    value,
    evidence,
    valid: true,
    requestDigest: canonicalDigest({ fixtureRequest: tokenId, sampleIndex, judge: reader.id }),
    rawDigest: canonicalDigest(rawOutput),
    rawOutput,
  }
}
function invalidTokenAttempt(tokenId, sampleIndex, reader, failure) {
  return {
    targetKind: "gate_token",
    targetId: tokenId,
    targetVersion: tokenSchema.digest,
    inputDigest: evidenceDigest,
    judgeProfileId: reader.id,
    judgeProfileVersion: reader.version,
    sampleIndex,
    seed: deriveSampleSeed(reader, sampleIndex),
    valid: false,
    failure,
    requestDigest: canonicalDigest({ fixtureRequest: tokenId, sampleIndex, judge: reader.id, failure }),
  }
}
const amountReadings = (values, reader = amountReader) =>
  values.map((value, sampleIndex) => tokenReading("requested_amount", value, sampleIndex, reader))
const benefitReadings = (values, reader = benefitReader) =>
  values.map((value, sampleIndex) => tokenReading("public_benefit", value, sampleIndex, reader))
const tokenCases = [
  {
    name: "numeric-median-resolved",
    tokenId: "requested_amount",
    attempts: amountReadings([9840, 9841, 9840]),
  },
  {
    name: "numeric-disagreement-tolerance-exceeded",
    tokenId: "requested_amount",
    attempts: amountReadings([9840, 9841, 9839]),
  },
  {
    name: "boolean-unanimous-resolved",
    tokenId: "public_benefit",
    attempts: benefitReadings([true, true, true]),
  },
  {
    name: "boolean-disagreement-tolerance-exceeded",
    tokenId: "public_benefit",
    attempts: benefitReadings([true, true, false]),
  },
  {
    name: "abstentions-insufficient-valid-readings",
    tokenId: "public_benefit",
    attempts: benefitReadings([true, null, null]),
  },
  {
    name: "invalid-attempts-insufficient-valid-readings",
    tokenId: "public_benefit",
    attempts: [
      tokenReading("public_benefit", true, 0, benefitReader),
      invalidTokenAttempt("public_benefit", 1, benefitReader, "refused"),
      invalidTokenAttempt("public_benefit", 2, benefitReader, "timeout"),
    ],
  },
  {
    name: "model-version-drift",
    tokenId: "public_benefit",
    attempts: benefitReadings([true, true, true]).map((reading) => ({
      ...reading,
      actualModelVersion: "model-x@2026-02-01",
    })),
  },
]
write("token-resolutions.json", {
  fixtureVersion: "1",
  description: "Pure Gate token resolutions recomputed by resolveToken(plan, tokenId, evidenceDigest, attempts).",
  schema: [amountToken, benefitToken],
  instruments: { requested_amount: [amountReader], public_benefit: [benefitReader] },
  evidenceDigest,
  cases: tokenCases.map(({ name, tokenId, attempts }) => ({
    name,
    tokenId,
    attempts,
    ...stored(resolveToken(gatePlan, tokenId, evidenceDigest, attempts)),
  })),
})

// ---------------------------------------------------------------------------
// Appraisal reports
// ---------------------------------------------------------------------------
const standard = {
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
const clarityJudge = profile(
  "clarity-judge",
  APPRAISAL_PROMPT_ID,
  APPRAISAL_PROMPT_VERSION,
  APPRAISAL_OUTPUT_SCHEMA_REF,
  APPRAISAL_PARSER_REF,
)
const appraisalPlan = defineAppraisalPlan(standard, [clarityJudge])
const dossierDigest = canonicalDigest({ fixture: "dossier-1" })
function appraisalReading(value, sampleIndex, actualModelVersion = MODEL_VERSION) {
  const evidence = [{ partId: "$subject", quote: "clear" }]
  const rawOutput = { value, evidence }
  return {
    targetKind: "appraisal",
    standardId: standard.id,
    standardVersion: standard.version,
    dossierDigest,
    judgeProfileId: clarityJudge.id,
    judgeProfileVersion: clarityJudge.version,
    actualModelVersion,
    sampleIndex,
    seed: deriveSampleSeed(clarityJudge, sampleIndex),
    value,
    evidence,
    valid: true,
    requestDigest: canonicalDigest({ fixtureRequest: "appraisal", sampleIndex, judge: clarityJudge.id }),
    rawDigest: canonicalDigest(rawOutput),
    rawOutput,
  }
}
function invalidAppraisalAttempt(sampleIndex, failure) {
  return {
    targetKind: "appraisal",
    targetId: standard.id,
    targetVersion: standard.version,
    inputDigest: dossierDigest,
    judgeProfileId: clarityJudge.id,
    judgeProfileVersion: clarityJudge.version,
    sampleIndex,
    seed: deriveSampleSeed(clarityJudge, sampleIndex),
    valid: false,
    failure,
    requestDigest: canonicalDigest({ fixtureRequest: "appraisal", sampleIndex, judge: clarityJudge.id, failure }),
  }
}
const gradeAttempts = (values, actualModelVersion = MODEL_VERSION) =>
  values.map((value, sampleIndex) => appraisalReading(value, sampleIndex, actualModelVersion))
const appraisalCases = [
  { name: "stable-accept-pass", attempts: gradeAttempts([4, 4, 5, 4, 5]) },
  { name: "stable-reject-fail", attempts: gradeAttempts([1, 2, 2, 2, 1]) },
  { name: "high-variance-voids-accept", attempts: gradeAttempts([1, 1, 5, 5, 5]) },
  { name: "stable-indeterminate", attempts: gradeAttempts([3, 3, 3, 3, 3]) },
  {
    name: "insufficient-valid-readings-invalid-not-negative",
    attempts: [
      ...gradeAttempts([1, 1, 1]),
      invalidAppraisalAttempt(3, "refused"),
      invalidAppraisalAttempt(4, "timeout"),
    ],
  },
  {
    name: "model-version-drift-instrument-drift",
    attempts: gradeAttempts([4, 4, 4, 4, 4], "model-x@2026-02-01"),
  },
]
write("appraisal-reports.json", {
  fixtureVersion: "1",
  description: "Pure Appraisal reports recomputed by appraise(plan, dossierDigest, attempts).",
  standard,
  judges: [clarityJudge],
  dossierDigest,
  cases: appraisalCases.map(({ name, attempts }) => ({
    name,
    attempts,
    ...stored(appraise(appraisalPlan, dossierDigest, attempts)),
  })),
})

console.log("Wrote conformance fixtures to", outDir)
