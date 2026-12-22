import type {
  Attempt,
  InvalidAttempt,
  JudgePort,
  JudgeProfile,
  JudgeRequest,
  JudgeResponse,
  Reading,
  TokenReading,
  TokenValue,
} from "../src/index.js"
import {
  APPRAISAL_OUTPUT_SCHEMA_REF,
  APPRAISAL_PROMPT_ID,
  APPRAISAL_PROMPT_VERSION,
  APPRAISAL_PARSER_REF,
  GATE_TOKEN_PROMPT_ID,
  GATE_TOKEN_PROMPT_VERSION,
  GATE_TOKEN_PARSER_REF,
  canonicalDigest,
  deriveSampleSeed,
  gateTokenOutputSchemaRef,
  templatePromptDigest,
} from "../src/index.js"
import type { LlmTokenDef } from "../src/index.js"

export const MODEL_VERSION = "model-x@2026-01-01"

export function modelProfile(id = "judge-a", version = "1", overrides: Partial<JudgeProfile> = {}): JudgeProfile {
  return {
    id,
    version,
    kind: "model",
    model: "model-x",
    modelVersion: MODEL_VERSION,
    promptId: GATE_TOKEN_PROMPT_ID,
    promptDigest: templatePromptDigest(GATE_TOKEN_PROMPT_ID, GATE_TOKEN_PROMPT_VERSION),
    params: { temperature: 0, seed: 17 },
    outputSchema: gateTokenOutputSchemaRef({ type: "number" }),
    parser: { ...GATE_TOKEN_PARSER_REF },
    ...overrides,
  }
}

export function gateProfile(
  id: string,
  token: Pick<LlmTokenDef, "type" | "enumValues">,
  version = "1",
  overrides: Partial<JudgeProfile> = {},
): JudgeProfile {
  return modelProfile(id, version, { outputSchema: gateTokenOutputSchemaRef(token), ...overrides })
}

export function appraisalProfile(id = "judge-a", version = "1", overrides: Partial<JudgeProfile> = {}): JudgeProfile {
  return modelProfile(id, version, {
    promptId: APPRAISAL_PROMPT_ID,
    promptDigest: templatePromptDigest(APPRAISAL_PROMPT_ID, APPRAISAL_PROMPT_VERSION),
    outputSchema: { ...APPRAISAL_OUTPUT_SCHEMA_REF },
    parser: { ...APPRAISAL_PARSER_REF },
    ...overrides,
  })
}

export function tokenReading(
  tokenId: string,
  schemaDigest: string,
  evidenceDigest: string,
  value: TokenValue | null,
  options: { sampleIndex?: number; profile?: JudgeProfile; actualModelVersion?: string } = {},
): TokenReading {
  const profile = options.profile ?? modelProfile()
  const sampleIndex = options.sampleIndex ?? 0
  const evidence: TokenReading["evidence"] = value === null ? [] : [{ partId: "budget", quote: "9840" }]
  const rawOutput = { value, evidence }
  const reading: TokenReading = {
    targetKind: "gate_token",
    tokenId,
    schemaDigest,
    evidenceDigest,
    judgeProfileId: profile.id,
    judgeProfileVersion: profile.version,
    sampleIndex,
    value,
    evidence,
    valid: true,
    requestDigest: canonicalDigest({ fixtureRequest: tokenId, sampleIndex, profile: profile.id }),
    rawDigest: canonicalDigest(rawOutput),
    rawOutput,
  }
  const seed = deriveSampleSeed(profile, sampleIndex)
  if (seed !== undefined) reading.seed = seed
  const actual = options.actualModelVersion
  if (actual !== undefined) reading.actualModelVersion = actual
  return reading
}

export function invalidTokenAttempt(
  tokenId: string,
  schemaDigest: string,
  evidenceDigest: string,
  failure: InvalidAttempt["failure"],
  options: { sampleIndex?: number; profile?: JudgeProfile; actualModelVersion?: string } = {},
): InvalidAttempt {
  const profile = options.profile ?? modelProfile()
  const sampleIndex = options.sampleIndex ?? 0
  const attempt: InvalidAttempt = {
    targetKind: "gate_token",
    targetId: tokenId,
    targetVersion: schemaDigest,
    inputDigest: evidenceDigest,
    judgeProfileId: profile.id,
    judgeProfileVersion: profile.version,
    sampleIndex,
    valid: false,
    failure,
    requestDigest: canonicalDigest({ fixtureRequest: tokenId, sampleIndex, profile: profile.id, failure }),
  }
  const seed = deriveSampleSeed(profile, sampleIndex)
  if (seed !== undefined) attempt.seed = seed
  if (options.actualModelVersion !== undefined) attempt.actualModelVersion = options.actualModelVersion
  return attempt
}

export function appraisalReading(
  standardId: string,
  standardVersion: string,
  dossierDigest: string,
  value: number,
  options: { sampleIndex?: number; profile?: JudgeProfile; actualModelVersion?: string } = {},
): Reading {
  const profile = options.profile ?? appraisalProfile()
  const sampleIndex = options.sampleIndex ?? 0
  const evidence: Reading["evidence"] = [{ partId: "$subject", quote: "clear" }]
  const rawOutput = { value, evidence }
  const reading: Reading = {
    targetKind: "appraisal",
    standardId,
    standardVersion,
    dossierDigest,
    judgeProfileId: profile.id,
    judgeProfileVersion: profile.version,
    sampleIndex,
    value,
    evidence,
    valid: true,
    requestDigest: canonicalDigest({ fixtureRequest: "appraisal", sampleIndex, profile: profile.id, value }),
    rawDigest: canonicalDigest(rawOutput),
    rawOutput,
  }
  const seed = deriveSampleSeed(profile, sampleIndex)
  if (seed !== undefined) reading.seed = seed
  if (options.actualModelVersion !== undefined) reading.actualModelVersion = options.actualModelVersion
  return reading
}

export function invalidAppraisalAttempt(
  standardId: string,
  standardVersion: string,
  dossierDigest: string,
  failure: InvalidAttempt["failure"],
  options: { sampleIndex?: number; profile?: JudgeProfile } = {},
): InvalidAttempt {
  const profile = options.profile ?? appraisalProfile()
  const sampleIndex = options.sampleIndex ?? 0
  const attempt: InvalidAttempt = {
    targetKind: "appraisal",
    targetId: standardId,
    targetVersion: standardVersion,
    inputDigest: dossierDigest,
    judgeProfileId: profile.id,
    judgeProfileVersion: profile.version,
    sampleIndex,
    valid: false,
    failure,
    requestDigest: canonicalDigest({ fixtureRequest: "appraisal", sampleIndex, profile: profile.id, failure }),
  }
  const seed = deriveSampleSeed(profile, sampleIndex)
  if (seed !== undefined) attempt.seed = seed
  return attempt
}

export type Script = (request: JudgeRequest) => JudgeResponse | Promise<JudgeResponse>

/** In-memory JudgePort that records every request and delegates to a script. */
export function scriptedPort(script: Script): JudgePort & { requests: JudgeRequest[] } {
  const requests: JudgeRequest[] = []
  return {
    requests,
    async read(request: JudgeRequest): Promise<JudgeResponse> {
      requests.push(request)
      return script(request)
    },
  }
}

export function jsonOutput(value: unknown): JudgeResponse {
  return { output: JSON.stringify(value), actualModelVersion: MODEL_VERSION }
}

export function canonicalAttempts<T extends Attempt>(attempts: T[]): T[] {
  return attempts
}
