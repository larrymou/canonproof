import { canonicalClone, canonicalDigest, deepFreeze, setOwn } from "../canonical.js"
import { CanonProofError } from "../errors.js"
import { collectRuleIssues, validateGatePlan } from "../validate.js"
import { createEvidenceBundle, type EvidenceBundle } from "../instruments/evidence.js"
import { gateTokenInstrument, type GateTokenJudgeRequest, type JudgePort, type JudgeProfile } from "../instruments/judge.js"
import type { Attempt, InvalidAttempt, TokenReading } from "../instruments/reading.js"
import { parseGateTokenOutput } from "../instruments/reading.js"
import { callJudgePort, isModelVersionDrift, profileForSample, rawOutputDigest } from "../instruments/sampling.js"
import type { Case, Fact, GateInput } from "./case.js"
import { ruleDependencyTokens, type Rule } from "./rule.js"
import type { GatePlan } from "./plan.js"
import type { LlmTokenDef } from "./schema.js"
import {
  missingEvidenceResolution,
  resolveToken,
  resolutionDigest,
  type GateResult,
  type TokenResolution,
} from "./resolution.js"
import { verify } from "./verify.js"

function normalizeEvidence(input: GateInput): EvidenceBundle | undefined {
  if (input.evidence === undefined) return undefined
  const recomputed = createEvidenceBundle(input.evidence.parts)
  if (recomputed.digest !== input.evidence.digest) {
    throw new CanonProofError("INVALID_INPUT", "EvidenceBundle digest does not match its frozen parts")
  }
  return recomputed
}

function invalidAttempt(
  token: LlmTokenDef,
  schemaDigest: string,
  evidenceDigest: string,
  profile: JudgeProfile,
  sampleIndex: number,
  requestDigest: string,
  failure: InvalidAttempt["failure"],
  rawDigest?: string,
  actualModelVersion?: string,
  rawOutput?: unknown,
): InvalidAttempt {
  const attempt: InvalidAttempt = {
    targetKind: "gate_token",
    targetId: token.id,
    targetVersion: schemaDigest,
    inputDigest: evidenceDigest,
    judgeProfileId: profile.id,
    judgeProfileVersion: profile.version,
    sampleIndex,
    valid: false,
    failure,
    requestDigest,
  }
  const seed = profile.params?.seed
  if (seed !== undefined) attempt.seed = seed
  if (rawDigest !== undefined) attempt.rawDigest = rawDigest
  if (rawDigest !== undefined && rawOutput !== undefined) attempt.rawOutput = rawOutput
  if (actualModelVersion !== undefined) attempt.actualModelVersion = actualModelVersion
  return attempt
}

async function sampleToken(
  plan: GatePlan,
  token: LlmTokenDef,
  evidence: EvidenceBundle,
  port: JudgePort,
): Promise<Attempt[]> {
  const attempts: Attempt[] = []
  const profiles = plan.instruments[token.id] ?? []
  const instrument = gateTokenInstrument(token)
  for (const profile of profiles) {
    for (let sampleIndex = 0; sampleIndex < token.resolution.samplesPerJudge; sampleIndex += 1) {
      const effectiveProfile = profileForSample(profile, sampleIndex)
      const request: GateTokenJudgeRequest = {
        kind: "gate_token",
        profile: effectiveProfile,
        token: instrument,
        schemaDigest: plan.schema.digest,
        evidence,
        sampleIndex,
      }
      const requestDigest = canonicalDigest(request)
      const call = await callJudgePort(port, request)
      const seed = effectiveProfile.params?.seed
      if (!call.ok) {
        attempts.push(invalidAttempt(token, plan.schema.digest, evidence.digest, effectiveProfile, sampleIndex, requestDigest, call.failure))
        continue
      }
      const raw = call.response.output
      const reportedVersion = call.response.actualModelVersion
      const actualModelVersion =
        typeof reportedVersion === "string" && reportedVersion.trim() !== "" ? reportedVersion : undefined
      const rawDigest = rawOutputDigest(raw)
      // Archive exactly the canonical JSON preimage whose digest is recorded.
      const rawOutput = rawDigest === undefined ? undefined : canonicalClone(raw)
      if (isModelVersionDrift(profile, actualModelVersion)) {
        attempts.push(invalidAttempt(token, plan.schema.digest, evidence.digest, effectiveProfile, sampleIndex, requestDigest, "version_drift", rawDigest, actualModelVersion, rawOutput))
        continue
      }
      const parsed = parseGateTokenOutput(rawOutput === undefined ? raw : rawOutput, token, evidence)
      if (!parsed.ok) {
        attempts.push(invalidAttempt(token, plan.schema.digest, evidence.digest, effectiveProfile, sampleIndex, requestDigest, parsed.failure, rawDigest, actualModelVersion, rawOutput))
        continue
      }
      const reading: TokenReading = {
        targetKind: "gate_token",
        tokenId: token.id,
        schemaDigest: plan.schema.digest,
        evidenceDigest: evidence.digest,
        judgeProfileId: profile.id,
        judgeProfileVersion: profile.version,
        sampleIndex,
        value: parsed.reading.value,
        evidence: parsed.reading.evidence,
        valid: true,
        requestDigest,
        rawDigest: rawDigest ?? canonicalDigest(rawOutput ?? raw),
        rawOutput: rawOutput ?? raw,
      }
      if (actualModelVersion !== undefined) reading.actualModelVersion = actualModelVersion
      if (seed !== undefined) reading.seed = seed
      attempts.push(reading)
    }
  }
  return attempts
}

/**
 * Impure Gate entry: freeze evidence, sample authorized instruments only for referenced LLM tokens,
 * record every attempt, deterministically resolve tokens into the Case, then call pure `verify`.
 */
export async function runGate(
  rule: Rule,
  input: GateInput,
  plan: GatePlan,
  port: JudgePort,
): Promise<GateResult> {
  const planIssues = validateGatePlan(plan)
  if (Array.isArray(planIssues)) {
    throw new CanonProofError("INVALID_PLAN", `Gate plan is invalid: ${planIssues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}`)
  }
  const ruleIssues = collectRuleIssues(plan.schema, rule)
  if (ruleIssues.length > 0) {
    throw new CanonProofError("INVALID_INPUT", `Rule is invalid for this Gate plan: ${ruleIssues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}`)
  }
  if (input.id !== undefined && (typeof input.id !== "string" || input.id.trim() === "")) {
    throw new CanonProofError("INVALID_INPUT", "Gate case id must be a non-empty string when supplied")
  }
  const evidence = normalizeEvidence(input)
  const evidenceDigest = evidence?.digest ?? canonicalDigest({ parts: [] })
  const facts: Record<string, Fact> = {}
  for (const [tokenId, fact] of Object.entries(input.facts ?? {})) {
    const token = plan.schema.tokens[tokenId]
    if (token === undefined || token.source === "llm") continue
    setOwn(facts, tokenId, { ...fact })
  }

  const referenced = ruleDependencyTokens(rule).filter((tokenId) => plan.schema.tokens[tokenId]?.source === "llm")
  const resolutions: TokenResolution[] = []
  for (const tokenId of referenced) {
    const token = plan.schema.tokens[tokenId] as LlmTokenDef
    let resolution: TokenResolution
    const kinds = new Set(evidence?.parts.map((part) => part.kind) ?? [])
    const absent = token.evidence.filter((kind) => !kinds.has(kind))
    if (evidence === undefined || absent.length > 0) {
      resolution = missingEvidenceResolution(plan, tokenId, evidenceDigest)
    } else {
      const attempts = await sampleToken(plan, token, evidence, port)
      resolution = resolveToken(plan, tokenId, evidence.digest, attempts)
    }
    resolutions.push(resolution)
    const provenance = resolutionDigest(resolution)
    if (resolution.status === "resolved") {
      setOwn(facts, tokenId, { status: "derived", value: resolution.value, provenance })
    } else {
      setOwn(facts, tokenId, { status: "unresolved", provenance })
    }
  }

  const caseId =
    input.id ?? `gate-case:${canonicalDigest({ ruleId: rule.id, ruleVersion: rule.version, facts, evidenceDigest })}`
  const completed: Case = evidence === undefined ? { id: caseId, facts } : { id: caseId, facts, evidence }
  const frozenCase = deepFreeze(completed)
  const verdict = verify(rule, frozenCase)
  return deepFreeze({
    ruleDigest: verdict.ruleDigest,
    schemaDigest: plan.schema.digest,
    planDigest: plan.digest,
    verdict,
    case: frozenCase,
    resolutions,
  })
}
