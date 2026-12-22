import test from "node:test"
import assert from "node:assert/strict"
import {
  APPRAISAL_OUTPUT_SCHEMA_REF,
  APPRAISAL_PROMPT_ID,
  APPRAISAL_PROMPT_VERSION,
  APPRAISAL_PARSER_REF,
  CanonProofValidationError,
  GATE_TOKEN_PARSER_REF,
  JudgeTimeoutError,
  JudgeTransportError,
  PROMPT_DEFINITIONS,
  appraisalCriterion,
  canonicalClone,
  canonicalDigest,
  createDossier,
  createEvidenceBundle,
  createOpenAICompatibleAdapter,
  defineAppraisalPlan,
  defineGatePlan,
  defineSchema,
  defineStandard,
  deriveSampleSeed,
  gateTokenInstrument,
  gateTokenOutputSchemaRef,
  profileForSample,
  runAppraisal,
  runGate,
  templatePromptDigest,
  validateGatePlan,
  validateJudgeProfile,
  validateRule,
  validateStandard,
  type GateTokenJudgeRequest,
  type JudgeProfile,
  type LlmTokenDef,
  type Rule,
  type Standard,
} from "../src/index.js"
import { MODEL_VERSION, appraisalProfile, gateProfile, jsonOutput, modelProfile, scriptedPort } from "./helpers.js"

const token: LlmTokenDef = {
  id: "flag",
  type: "boolean",
  source: "llm",
  question: "Is the flag set in the recorded note?",
  evidence: ["note"],
  resolution: { id: "flag-rule", version: "1", samplesPerJudge: 3, minValid: 3, agreement: ["unanimous"] },
}
const schema = defineSchema([token])
const profile = gateProfile("flag-reader", token)
const evidence = createEvidenceBundle([{ id: "note", kind: "note", content: "The flag is set." }])
const rule: Rule = {
  id: "G-flag",
  version: "1",
  intent: "The flag must be set.",
  requires: ["flag"],
  all: [{ fact: "flag", op: "eq", value: true }],
  any: [],
  none: [],
}
const standard: Standard = {
  id: "S-quality",
  version: "1",
  intent: "Clear work meets the standard.",
  rubric: {
    dimension: "clarity",
    scale: { type: "integer", min: 1, max: 5 },
    anchors: { "1": "Unclear.", "5": "Clear." },
    evidence: "required",
  },
  context: ["doc"],
  tolerance: {
    id: "tolerance",
    version: "1",
    samplesPerJudge: 3,
    minValid: 3,
    stability: [{ stat: "range", op: "lte", value: 1 }],
    accept: [{ stat: "median", op: "gte", value: 4 }],
    reject: [{ stat: "median", op: "lte", value: 2 }],
  },
}
const dossier = createDossier({ id: "dossier", subject: "It is clear.", context: [{ id: "doc", kind: "doc", content: "Clear work." }] })

function issuesOf(fn: () => unknown) {
  try {
    fn()
  } catch (error) {
    assert.ok(error instanceof CanonProofValidationError)
    return error.issues
  }
  assert.fail("expected validation failure")
}

test("prompt pins are content addresses of the actual registered templates", () => {
  const gateDigest = templatePromptDigest("canonproof.gate-token", "1")
  const appraisalDigest = templatePromptDigest(APPRAISAL_PROMPT_ID, APPRAISAL_PROMPT_VERSION)
  assert.notEqual(gateDigest, appraisalDigest)
  assert.throws(() => templatePromptDigest("invented-prompt", "1"))
  const gatePrompt = PROMPT_DEFINITIONS.find((entry) => entry.id === "canonproof.gate-token")!
  assert.equal(gatePrompt.digest, gateDigest)
  const promptBody = {
    kind: "canonproof.prompt",
    formatVersion: 1,
    id: gatePrompt.id,
    promptVersion: gatePrompt.version,
    task: gatePrompt.task,
    systemTemplate: gatePrompt.systemTemplate,
    userTemplate: gatePrompt.userTemplate,
  }
  assert.equal(canonicalDigest(promptBody), gatePrompt.digest)
  assert.notEqual(canonicalDigest({ ...promptBody, systemTemplate: `${gatePrompt.systemTemplate}\nChanged instruction.` }), gatePrompt.digest)
  assert.notEqual(gateTokenOutputSchemaRef({ type: "boolean" }).digest, gateTokenOutputSchemaRef({ type: "number" }).digest)
  assert.notEqual(GATE_TOKEN_PARSER_REF.digest, APPRAISAL_PARSER_REF.digest)
  assert.notEqual(GATE_TOKEN_PARSER_REF.digest, "1")
})

test("plans reject fake, stale or cross-task prompt/schema/parser pins", () => {
  const fakeId = gateProfile("fake-id", token, "1", { promptId: "invented-prompt", promptDigest: `sha256:${"0".repeat(64)}` }) as JudgeProfile
  const fakeIdIssues = issuesOf(() => defineGatePlan(schema, { flag: [fakeId] }))
  assert.ok(fakeIdIssues.some((entry) => entry.path.endsWith("promptId") && entry.message.includes("registered")))

  const stalePrompt = gateProfile("stale-prompt", token, "1", {
    promptId: APPRAISAL_PROMPT_ID,
    promptDigest: templatePromptDigest(APPRAISAL_PROMPT_ID, APPRAISAL_PROMPT_VERSION),
  }) as JudgeProfile
  const stalePromptIssues = issuesOf(() => defineGatePlan(schema, { flag: [stalePrompt] }))
  assert.ok(stalePromptIssues.some((entry) => entry.path.endsWith("promptDigest")))

  const wrongSchema = gateProfile("wrong-schema", token, "1", {
    outputSchema: gateTokenOutputSchemaRef({ type: "number" }),
  }) as JudgeProfile
  const wrongSchemaIssues = issuesOf(() => defineGatePlan(schema, { flag: [wrongSchema] }))
  assert.ok(wrongSchemaIssues.some((entry) => entry.path.endsWith("outputSchema")))

  const wrongParser = gateProfile("wrong-parser", token, "1", { parser: { ...APPRAISAL_PARSER_REF } }) as JudgeProfile
  const wrongParserIssues = issuesOf(() => defineGatePlan(schema, { flag: [wrongParser] }))
  assert.ok(wrongParserIssues.some((entry) => entry.path.endsWith("parser")))

  const fakeSchemaDigest = gateProfile("fake-schema-digest", token, "1", {
    outputSchema: { ...gateTokenOutputSchemaRef({ type: "boolean" }), digest: `sha256:${"f".repeat(64)}` },
  }) as JudgeProfile
  assert.ok(issuesOf(() => defineGatePlan(schema, { flag: [fakeSchemaDigest] })).some((entry) => entry.path.endsWith("outputSchema")))

  assert.ok(issuesOf(() => defineAppraisalPlan(standard, [profile])).some((entry) => entry.path.includes("promptId")))
  assert.ok(issuesOf(() => defineGatePlan(schema, { flag: [appraisalProfile("wrong-task")] })).length >= 3)

  const missingDigest = canonicalClone(profile)
  delete (missingDigest.outputSchema as unknown as Record<string, unknown>).digest
  const missingIssues = validateJudgeProfile(missingDigest)
  assert.ok(Array.isArray(missingIssues) && missingIssues.some((entry) => entry.path.endsWith("outputSchema.digest")))
  assert.deepEqual(validateGatePlan(gatePlan), { valid: true })
})

const gatePlan = defineGatePlan(schema, { flag: [profile] })

test("Gate and Appraisal instrument tasks never carry resolution or tolerance policy", async () => {
  const gatePort = scriptedPort((request) => {
    if (request.kind !== "gate_token") assert.fail("wrong request kind")
    assert.equal("resolution" in request.token, false)
    assert.deepEqual(Object.keys(request.token).sort(), ["enumValues", "evidence", "id", "question", "source", "type", "unit"].filter((key) => Object.hasOwn(request.token, key)).sort())
    assert.equal(JSON.stringify(request.token).includes("minValid"), false)
    assert.equal(JSON.stringify(request.token).includes("samplesPerJudge"), false)
    return jsonOutput({ value: true, evidence: [{ partId: "note", quote: "flag is set" }] })
  })
  const gateResult = await runGate(rule, { id: "case-policy-free", evidence }, gatePlan, gatePort)
  assert.equal(gateResult.verdict.status, "pass")
  assert.equal(gatePort.requests.length, 3)

  const appPlan = defineAppraisalPlan(standard, [appraisalProfile("judge")])
  const appPort = scriptedPort((request) => {
    if (request.kind !== "appraisal") assert.fail("wrong request kind")
    assert.equal("tolerance" in request.standard, false)
    assert.deepEqual(Object.keys(request.standard).sort(), ["context", "id", "intent", "rubric", "version"])
    assert.equal(JSON.stringify(request.standard).includes("samplesPerJudge"), false)
    assert.equal("tolerance" in request.profile, false)
    return jsonOutput({ value: 5, evidence: [{ partId: "doc", quote: "Clear work" }] })
  })
  const report = await runAppraisal(appPlan, dossier, appPort)
  assert.equal(report.status, "pass")
  assert.equal(appPort.requests.length, 3)
  assert.deepEqual(Object.keys(appraisalCriterion(standard)).sort(), ["context", "id", "intent", "rubric", "version"])
  assert.equal(gateTokenInstrument(token).source, "llm")
})

test("runners derive a distinct recorded seed for every planned model sample", async () => {
  const gatePort = scriptedPort((request) => {
    if (request.kind !== "gate_token") assert.fail("wrong request kind")
    assert.equal(request.profile.params?.seed, deriveSampleSeed(profile, request.sampleIndex))
    return jsonOutput({ value: true, evidence: [{ partId: "note", quote: "flag is set" }] })
  })
  const result = await runGate(rule, { id: "case-seeds", evidence }, gatePlan, gatePort)
  if (gatePort.requests[0]?.kind !== "gate_token" || gatePort.requests[1]?.kind !== "gate_token" || gatePort.requests[2]?.kind !== "gate_token") assert.fail("missing requests")
  const gateSeeds = [0, 1, 2].map((index) => deriveSampleSeed(profile, index))
  assert.equal(new Set(gateSeeds).size, 3)
  assert.equal(typeof gateSeeds[0], "number")
  assert.deepEqual(gatePort.requests.map((request) => request.profile.params?.seed), gateSeeds)
  assert.deepEqual(result.resolutions[0]?.attempts.map((attempt) => attempt.seed), gateSeeds)
  assert.equal(profile.params?.seed, 17)
  assert.notEqual(profileForSample(profile, 1).params?.seed, profile.params?.seed)
  for (const attempt of result.resolutions[0]?.attempts ?? []) {
    if (!attempt.valid || attempt.targetKind !== "gate_token") assert.fail("expected valid reading")
    assert.match(attempt.requestDigest, /^sha256:[0-9a-f]{64}$/)
    assert.notEqual(attempt.requestDigest, attempt.rawDigest)
  }

  const noSeedProfile: JudgeProfile = { ...profile, params: { temperature: 0.7 } }
  const noSeedPlan = defineGatePlan(schema, { flag: [noSeedProfile] })
  const noSeedPort = scriptedPort(() => jsonOutput({ value: true, evidence: [{ partId: "note", quote: "flag is set" }] }))
  const noSeed = await runGate(rule, { id: "case-generated-seeds", evidence }, noSeedPlan, noSeedPort)
  const generated = noSeed.resolutions[0]?.attempts.map((attempt) => attempt.seed) ?? []
  assert.equal(generated.length, 3)
  assert.equal(new Set(generated).size, 3)
  assert.equal(generated.every((seed) => typeof seed === "number"), true)

  const appPlan = defineAppraisalPlan(standard, [appraisalProfile("judge")])
  const appPort = scriptedPort((request) => {
    if (request.kind !== "appraisal") assert.fail("wrong request kind")
    assert.equal(request.profile.params?.seed, deriveSampleSeed(appPlan.judges[0]!, request.sampleIndex))
    return jsonOutput({ value: 5, evidence: [{ partId: "doc", quote: "Clear work" }] })
  })
  const report = await runAppraisal(appPlan, dossier, appPort)
  const appSeeds = report.attempts.map((attempt) => attempt.seed)
  assert.equal(new Set(appSeeds).size, 3)
  assert.equal(report.attempts.every((attempt) => typeof attempt.requestDigest === "string" && attempt.requestDigest.length === 71), true)
})

function validRequest(): GateTokenJudgeRequest {
  return {
    kind: "gate_token",
    profile,
    token: gateTokenInstrument(token),
    schemaDigest: schema.digest,
    evidence,
    sampleIndex: 0,
  }
}

test("reference adapter refuses profiles whose pinned artifacts are not the implemented ones, before fetch", async () => {
  let fetches = 0
  const adapter = createOpenAICompatibleAdapter({
    fetch: (async () => {
      fetches += 1
      return new Response("{}", { status: 200 })
    }) as typeof fetch,
  })
  const fake = { ...validRequest(), profile: { ...profile, promptDigest: `sha256:${"a".repeat(64)}` } }
  await assert.rejects(() => adapter.read(fake), JudgeTransportError)
  assert.equal(fetches, 0)

  const fakeSchema = { ...validRequest(), profile: { ...profile, outputSchema: { ...gateTokenOutputSchemaRef({ type: "number" }) } } }
  await assert.rejects(() => adapter.read(fakeSchema), JudgeTransportError)
  assert.equal(fetches, 0)
  assert.equal(APPRAISAL_OUTPUT_SCHEMA_REF.version, "1")
})

test("reference adapter fails closed when runtime model identity is omitted and records transport failure", async () => {
  const noVersion = (async () => new Response(JSON.stringify({
    choices: [{ finish_reason: "stop", message: { role: "assistant", content: JSON.stringify({ value: true, evidence: [{ partId: "note", quote: "flag is set" }] }) } }],
  }), { status: 200 })) as typeof fetch
  const adapter = createOpenAICompatibleAdapter({ fetch: noVersion })
  await assert.rejects(() => adapter.read(validRequest()), (error: unknown) =>
    error instanceof JudgeTransportError && error.message.includes("runtime model version"))
  const result = await runGate(rule, { id: "case-no-version", evidence }, gatePlan, adapter)
  assert.equal(result.verdict.status, "unknown")
  assert.equal(result.resolutions[0]?.summary.invalidAttempts, 3)
  assert.equal(result.resolutions[0]?.attempts.every((attempt) => !attempt.valid && attempt.failure === "transport_error"), true)

  const truncated = (async () => new Response(JSON.stringify({
    model: MODEL_VERSION,
    choices: [{ finish_reason: "length", message: { role: "assistant", content: "{\"value\":true,\"evidence\":[" } }],
  }), { status: 200 })) as typeof fetch
  const truncatedAdapter = createOpenAICompatibleAdapter({ fetch: truncated })
  await assert.rejects(() => truncatedAdapter.read(validRequest()), JudgeTransportError)
})

test("reference adapter timeout covers a stalled response body, not only response headers", async () => {
  const stalledFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const signal = init?.signal
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        const abort = () => {
          const error = new Error("aborted while reading body")
          error.name = "AbortError"
          controller.error(error)
        }
        if (signal?.aborted) abort()
        else signal?.addEventListener("abort", abort, { once: true })
      },
    })
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } })
  }) as typeof fetch
  const adapter = createOpenAICompatibleAdapter({ fetch: stalledFetch, timeoutMs: 25 })
  const started = Date.now()
  await assert.rejects(() => adapter.read(validRequest()), JudgeTimeoutError)
  assert.ok(Date.now() - started < 1000)
})

test("unknown fields are rejected at every declaration layer rather than silently dropped", () => {
  const typo = canonicalClone(standard)
  ;(typo.tolerance as unknown as Record<string, unknown>).minValidPerjudge = 5
  const standardIssues = validateStandard(typo)
  assert.ok(Array.isArray(standardIssues) && standardIssues.some((entry) => entry.path.endsWith("minValidPerjudge")))
  assert.ok(issuesOf(() => defineAppraisalPlan(typo, [appraisalProfile("judge")])).some((entry) => entry.path.endsWith("minValidPerjudge")))

  const extraToken = { ...token, unexpected: true } as unknown as LlmTokenDef
  assert.ok(issuesOf(() => defineSchema([extraToken])).length > 0)

  const extraRule = { ...rule, threshold: 5 } as unknown as Rule
  const extraRuleIssues = validateRule(schema, extraRule)
  assert.ok(Array.isArray(extraRuleIssues) && extraRuleIssues.some((entry) => entry.path.endsWith("threshold")))
  const extraPlan = defineGatePlan(schema, { flag: [profile] })
  assert.ok(Array.isArray(validateGatePlan({ ...extraPlan, note: "extra" } as typeof extraPlan)))

  const extraRubric = canonicalClone(standard)
  ;(extraRubric.rubric as unknown as Record<string, unknown>).weight = 2
  assert.ok(issuesOf(() => defineStandard(extraRubric)).some((entry) => entry.path.endsWith("weight")))

  const extraCondition = canonicalClone(standard)
  ;(extraCondition.tolerance.stability[0] as unknown as Record<string, unknown>).weight = 2
  assert.ok(issuesOf(() => defineStandard(extraCondition)).some((entry) => entry.path.endsWith("weight")))

  const extraProfile = { ...profile, custom: true } as unknown as JudgeProfile
  assert.equal(Array.isArray(validateJudgeProfile(extraProfile)), true)

  const badModelParams = gateProfile("bad-params", token, "1", { params: { temperature: 0, maxTokens: 5 } as never }) as JudgeProfile
  assert.ok(issuesOf(() => defineGatePlan(schema, { flag: [badModelParams] })).some((entry) => entry.path.endsWith("maxTokens")))
  assert.equal(modelProfile("plain").promptDigest?.startsWith("sha256:"), true)
})
