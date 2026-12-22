import test from "node:test"
import assert from "node:assert/strict"
import {
  CanonProofValidationError,
  defineAppraisalPlan,
  defineGatePlan,
  defineRulebook,
  defineSchema,
  defineStandard,
  isValid,
  validateAppraisalPlan,
  validateGatePlan,
  validateJudgeProfile,
  validateResolutionPolicy,
  validateRule,
  validateRulebook,
  validateStandard,
  validateToken,
  validateTokens,
  validateTolerance,
  type Issue,
  type JudgeProfile,
  type LlmTokenDef,
  type Rule,
  type Standard,
  type TokenDef,
} from "../src/index.js"
import { appraisalProfile, gateProfile, modelProfile } from "./helpers.js"

function thrownIssues(fn: () => unknown): Issue[] {
  try {
    fn()
  } catch (error) {
    assert.ok(error instanceof CanonProofValidationError)
    return error.issues
  }
  assert.fail("expected CanonProofValidationError")
}

const schema = defineSchema([
  { id: "a", type: "boolean" },
  { id: "b", type: "boolean" },
  { id: "n", type: "number" },
  { id: "title", type: "string" },
  { id: "kind", type: "enum", enumValues: ["x", "y"] },
])

const validRule: Rule = {
  id: "R-1",
  version: "1",
  intent: "A is true and the numeric score is bounded.",
  requires: ["a", "n"],
  optional: ["b"],
  all: [
    { fact: "a", op: "eq", value: true },
    { fact: "n", op: "gte", value: 0 },
  ],
  any: [],
  none: [],
}

const llmToken: LlmTokenDef = {
  id: "notice_is_official",
  type: "boolean",
  source: "llm",
  question: "Is the notice an official communication of the owner?",
  evidence: ["notice_text", "owner_registry"],
  resolution: { id: "p", version: "1", samplesPerJudge: 2, minValid: 2, agreement: ["unanimous"] },
}

const validStandard: Standard = {
  id: "S-1",
  version: "1",
  intent: "The explanation is clear to a member.",
  rubric: {
    dimension: "clarity",
    scale: { type: "integer", min: 1, max: 5 },
    anchors: { "1": "Opaque.", "3": "Main reason stated.", "5": "Clear and complete." },
    evidence: "required",
  },
  context: ["rationale_text"],
  tolerance: {
    id: "tol",
    version: "1",
    samplesPerJudge: 2,
    minValid: 2,
    stability: [{ stat: "range", op: "lte", value: 2 }],
    accept: [{ stat: "median", op: "gte", value: 4 }],
    reject: [{ stat: "median", op: "lte", value: 2 }],
  },
}

test("valid definitions return {valid:true} and define functions freeze compiled objects", () => {
  assert.deepEqual(validateTokens([{ id: "a", type: "boolean" }]), { valid: true })
  assert.equal(isValid(validateRule(schema, validRule)), true)
  assert.equal(isValid(validateRulebook(schema, [validRule], [validStandard])), true)
  assert.equal(isValid(validateStandard(validStandard)), true)
  assert.equal(isValid(validateTolerance(validStandard.tolerance)), true)
  assert.equal(isValid(validateJudgeProfile(modelProfile())), true)
  const defined = defineStandard(validStandard)
  assert.equal(Object.isFrozen(defined), true)
  assert.equal(Object.isFrozen(defined.tolerance.accept), true)
})

test("token definitions enforce ids, enum values, LLM question/evidence and closed resolution policy", () => {
  const duplicates = thrownIssues(() => defineSchema([{ id: "a", type: "boolean" }, { id: "a", type: "number" }]))
  assert.ok(duplicates.some((issue) => issue.code === "I1" && issue.path === "tokens[1].id"))

  const enumMissing = thrownIssues(() => defineSchema([{ id: "kind", type: "enum" }]))
  assert.ok(enumMissing.some((issue) => issue.code === "I9" && issue.path.endsWith(".enumValues")))

  const nonEnumValues = thrownIssues(() => defineSchema([{ id: "a", type: "boolean", enumValues: ["x"] }]))
  assert.ok(nonEnumValues.some((issue) => issue.code === "I9"))

  const badLlm = thrownIssues(() =>
    defineSchema([
      {
        id: "flag",
        type: "boolean",
        source: "llm",
        question: "Evaluate ```return true```",
        evidence: [],
        resolution: { id: "p", version: "1", samplesPerJudge: 0, minValid: 0, agreement: [] },
      },
    ]),
  )
  assert.ok(badLlm.some((issue) => issue.code === "I9" && issue.path.endsWith(".question")))
  assert.ok(badLlm.some((issue) => issue.code === "I9" && issue.path.endsWith(".evidence")))
  assert.ok(badLlm.some((issue) => issue.code === "I10" && issue.path.endsWith(".samplesPerJudge")))
  assert.ok(badLlm.some((issue) => issue.code === "I10" && issue.path.endsWith(".minValid")))
  assert.ok(badLlm.some((issue) => issue.code === "I10" && issue.path.endsWith(".agreement")))

  const badStat = thrownIssues(() =>
    defineSchema([
      {
        ...llmToken,
        resolution: {
          id: "p",
          version: "1",
          samplesPerJudge: 2,
          minValid: 2,
          agreement: [{ stat: "maxDelta", op: "lte" as const, value: 1 }],
        },
      },
    ]),
  )
  assert.ok(badStat.some((issue) => issue.code === "I10" && issue.message.includes("agreement")))

  const badThreshold = thrownIssues(() =>
    defineSchema([
      {
        ...llmToken,
        resolution: {
          id: "p",
          version: "1",
          samplesPerJudge: 2,
          minValid: 2,
          agreement: [{ stat: "agreement", op: "gte" as const, value: 1.5 }],
        },
      },
    ]),
  )
  assert.ok(badThreshold.some((issue) => issue.code === "I10" && issue.message.includes("[0, 1]")))

  const unknownSource = thrownIssues(() => defineSchema([{ id: "x", type: "boolean", source: "magic" } as unknown as TokenDef]))
  assert.ok(unknownSource.some((issue) => issue.code === "I1" && issue.path.endsWith(".source")))
})

test("rule validation enforces closed vocabulary, type matching, non-empty structure and plain intent", () => {
  const cases: [Partial<Rule>, string][] = [
    [{ all: [{ fact: "ghost", op: "present" }] }, "I3"],
    [{ all: [{ fact: "kind", op: "present" }] }, "I3"],
    [{ optional: ["a"] }, "I4"],
    [{ all: [], any: [], none: [] }, "I5"],
    [{ any: [[]] }, "I6"],
    [{ all: [{ fact: "a", op: "eq", value: "true" } as never] }, "I7"],
    [{ all: [{ fact: "kind", op: "in", value: ["x", "z"] }] }, "I7"],
    [{ all: [{ fact: "a", op: "gte", value: 1 }] }, "I7"],
    [{ all: [{ fact: "n", op: "matches", value: "^1" }] }, "I7"],
    [{ all: [{ fact: "title", op: "matches", value: "[" }] }, "I7"],
    [{ all: [{ fact: "title", op: "in", value: [] }] }, "I7"],
    [{ intent: "Do this <script>alert(1)</script>" }, "I8"],
    [{ version: "" }, "I2"],
  ]
  for (const [override, code] of cases) {
    const result = validateRule(schema, { ...validRule, ...override })
    assert.equal(Array.isArray(result), true)
    if (Array.isArray(result)) {
      assert.ok(result.some((issue) => issue.code === code), `expected ${code}, got ${result.map((issue) => `${issue.code}:${issue.path}`).join(", ")}`)
    }
  }
})

test("rulebook rejects duplicate rule and standard ids", () => {
  const issues = thrownIssues(() => defineRulebook(schema, [validRule, { ...validRule, version: "2" }], [validStandard, { ...validStandard, version: "2" }]))
  assert.ok(issues.some((issue) => issue.code === "I2" && issue.path === "gates[1].id"))
  assert.ok(issues.some((issue) => issue.code === "A1" && issue.path === "standards[1].id"))
})

test("standard validation enforces scale, anchors, evidence mode, context and tolerance declarations", () => {
  const badScale = validateStandard({
    ...validStandard,
    rubric: { ...validStandard.rubric, scale: { type: "integer", min: 5, max: 1 } },
  })
  assert.ok(Array.isArray(badScale) && badScale.some((issue) => issue.code === "A2"))

  const badAnchor = validateStandard({
    ...validStandard,
    rubric: { ...validStandard.rubric, anchors: { "1": "Opaque.", "9": "Off scale." } },
  })
  assert.ok(Array.isArray(badAnchor) && badAnchor.some((issue) => issue.code === "A2" && issue.message.includes("outside")))

  const badEvidence = validateStandard({
    ...validStandard,
    rubric: { ...validStandard.rubric, evidence: "whenever" as never },
  })
  assert.ok(Array.isArray(badEvidence) && badEvidence.some((issue) => issue.code === "A2"))

  const badTolerance = validateStandard({
    ...validStandard,
    tolerance: { ...validStandard.tolerance, accept: [], stability: [{ stat: "variance", op: "lte", value: 2 }] },
  })
  assert.ok(Array.isArray(badTolerance) && badTolerance.filter((issue) => issue.code === "A4").length >= 2)

  const badContext = validateStandard({ ...validStandard, context: ["rationale_text", "rationale_text"] })
  assert.ok(Array.isArray(badContext) && badContext.some((issue) => issue.code === "A3"))

  const badIntent = validateStandard({ ...validStandard, intent: "Grade using {{ secret_threshold }}" })
  assert.ok(Array.isArray(badIntent) && badIntent.some((issue) => issue.code === "A7"))
})

test("Gate plan binds a non-empty pinned panel to every LLM token and enforces planned capacity", () => {
  const llmSchema = defineSchema([llmToken, { id: "external", type: "boolean" }])
  const profile = gateProfile("reader", llmToken)

  const missing = thrownIssues(() => defineGatePlan(llmSchema, {}))
  assert.ok(missing.some((issue) => issue.code === "I11" && issue.path === "instruments.notice_is_official"))

  const emptyPanel = thrownIssues(() => defineGatePlan(llmSchema, { notice_is_official: [] }))
  assert.ok(emptyPanel.some((issue) => issue.code === "I11"))

  const extraExternal = thrownIssues(() => defineGatePlan(llmSchema, { notice_is_official: [profile], external: [profile] }))
  assert.ok(extraExternal.some((issue) => issue.code === "I11" && issue.path === "instruments.external"))

  const unpinned: JudgeProfile = { id: "reader", version: "1", kind: "model", model: "model-x" }
  const unpinnedIssues = thrownIssues(() => defineGatePlan(llmSchema, { notice_is_official: [unpinned] }))
  assert.ok(unpinnedIssues.some((issue) => issue.code === "A5" && issue.path.endsWith(".modelVersion")))
  assert.ok(unpinnedIssues.some((issue) => issue.code === "A5" && issue.path.endsWith(".promptDigest")))

  const capacityToken: LlmTokenDef = {
    ...llmToken,
    resolution: { ...llmToken.resolution, samplesPerJudge: 1, minValid: 3 },
  }
  const capacitySchema = defineSchema([capacityToken])
  const capacity = thrownIssues(() => defineGatePlan(capacitySchema, { notice_is_official: [profile] }))
  assert.ok(capacity.some((issue) => issue.code === "I11" && issue.message.includes("exceeds planned readings")))

  const plan = defineGatePlan(llmSchema, { notice_is_official: [profile] })
  assert.equal(isValid(validateGatePlan(plan)), true)
  const tampered = { ...plan, digest: "sha256:forged" }
  const tamperedResult = validateGatePlan(tampered)
  assert.ok(Array.isArray(tamperedResult) && tamperedResult.some((issue) => issue.path === "digest"))
})

test("Appraisal plan binds a non-empty panel, pinned profiles and sufficient planned readings", () => {
  const empty = thrownIssues(() => defineAppraisalPlan(validStandard, []))
  assert.ok(empty.some((issue) => issue.code === "A6"))

  const humanUnqualified: JudgeProfile = { id: "human-1", version: "1", kind: "human" }
  const humanIssues = thrownIssues(() => defineAppraisalPlan(validStandard, [humanUnqualified]))
  assert.ok(humanIssues.some((issue) => issue.code === "A5" && issue.path.endsWith(".qualification")))

  const profile = appraisalProfile("judge-a")
  const duplicate = thrownIssues(() => defineAppraisalPlan(validStandard, [profile, profile]))
  assert.ok(duplicate.some((issue) => issue.code === "A6" && issue.message.includes("duplicate")))

  const tightStandard: Standard = {
    ...validStandard,
    tolerance: { ...validStandard.tolerance, samplesPerJudge: 1, minValid: 3 },
  }
  const capacity = thrownIssues(() => defineAppraisalPlan(tightStandard, [profile]))
  assert.ok(capacity.some((issue) => issue.code === "A6" && issue.message.includes("exceeds planned readings")))

  const plan = defineAppraisalPlan(validStandard, [profile])
  assert.equal(isValid(validateAppraisalPlan(plan)), true)
  const tampered = { ...plan, standardDigest: "sha256:forged" }
  const tamperedResult = validateAppraisalPlan(tampered)
  assert.ok(Array.isArray(tamperedResult) && tamperedResult.some((issue) => issue.path === "standardDigest"))

  const human: JudgeProfile = { id: "human-1", version: "1", kind: "human", qualification: "Trained accessibility reviewer" }
  const humanPlan = defineAppraisalPlan(validStandard, [human])
  assert.equal(isValid(validateAppraisalPlan(humanPlan)), true)
})

test("invalid standard definitions are rejected at load, not at decision time", () => {
  assert.throws(() => defineStandard({ ...validStandard, tolerance: { ...validStandard.tolerance, samplesPerJudge: 0 } }), CanonProofValidationError)
})

test("standalone token and resolution-policy validators expose the normative validation API", () => {
  const token: LlmTokenDef = {
    id: "notice_is_official",
    type: "boolean",
    source: "llm",
    question: "Is the notice official?",
    evidence: ["notice"],
    resolution: { id: "notice-policy", version: "1", samplesPerJudge: 3, minValid: 2, agreement: ["unanimous"] },
  }
  assert.deepEqual(validateToken(token), { valid: true })
  assert.deepEqual(validateResolutionPolicy(token.resolution), { valid: true })
  assert.deepEqual(validateResolutionPolicy(token.resolution, "boolean"), { valid: true })

  const badToken = validateToken({ ...token, question: "" })
  assert.ok(Array.isArray(badToken) && badToken.some((issue) => issue.code === "I9" && issue.path.endsWith(".question")))

  const numericPolicy = {
    id: "precision",
    version: "1",
    samplesPerJudge: 3,
    minValid: 2,
    agreement: [{ stat: "maxDelta" as const, op: "lte" as const, value: 1 }],
  }
  assert.deepEqual(validateResolutionPolicy(numericPolicy), { valid: true })
  const categoricalMismatch = validateResolutionPolicy(numericPolicy, "boolean")
  assert.ok(Array.isArray(categoricalMismatch) && categoricalMismatch.some((issue) => issue.code === "I10" && issue.path.endsWith(".stat")))

  const badPolicy = validateResolutionPolicy({ ...numericPolicy, samplesPerJudge: 0 })
  assert.ok(Array.isArray(badPolicy) && badPolicy.some((issue) => issue.code === "I10"))
})

test("malformed standards and invalid per-judge minima are rejected as validation issues, never raw TypeErrors", () => {
  const missingTolerance = { ...validStandard, tolerance: undefined } as unknown as Standard
  const issues = thrownIssues(() => defineAppraisalPlan(missingTolerance, [appraisalProfile()]))
  assert.ok(issues.some((issue) => issue.code === "A4" && issue.path === "standard.tolerance"))

  const badPerJudge = validateTolerance({
    ...validStandard.tolerance,
    samplesPerJudge: 2,
    minValid: 1,
    minValidPerJudge: 3,
  })
  assert.ok(Array.isArray(badPerJudge) && badPerJudge.some((issue) => issue.code === "A4" && issue.path.endsWith(".minValidPerJudge")))
})
