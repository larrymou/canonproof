import { canonicalClone, canonicalDigest, deepFreeze } from "../canonical.js"
import { CanonProofError } from "../errors.js"
import { appraisalCriterion, type JudgePort, type JudgeProfile } from "../instruments/judge.js"
import type { Attempt, InvalidAttempt, Reading } from "../instruments/reading.js"
import { parseAppraisalOutput } from "../instruments/reading.js"
import { callJudgePort, isModelVersionDrift, profileForSample, rawOutputDigest } from "../instruments/sampling.js"
import { createDossier, type Dossier } from "./dossier.js"
import { appraise, missingContextReport } from "./appraise.js"
import type { AppraisalReport } from "./report.js"
import type { AppraisalPlan } from "./tolerance.js"
import { validateAppraisalPlan } from "../validate.js"

function normalizeDossier(dossier: Dossier): Dossier {
  const recomputed = createDossier({
    id: dossier.id,
    subject: dossier.subject.content,
    context: dossier.context.parts.map((part) => ({ id: part.id, kind: part.kind, content: part.content })),
  })
  if (recomputed.digest !== dossier.digest || recomputed.subject.digest !== dossier.subject.digest) {
    throw new CanonProofError("INVALID_INPUT", "Dossier digest does not match its frozen subject and context")
  }
  return recomputed
}

function invalidAttempt(
  plan: AppraisalPlan,
  dossierDigest: string,
  profile: JudgeProfile,
  sampleIndex: number,
  requestDigest: string,
  failure: InvalidAttempt["failure"],
  rawDigest?: string,
  actualModelVersion?: string,
  rawOutput?: unknown,
): InvalidAttempt {
  const attempt: InvalidAttempt = {
    targetKind: "appraisal",
    targetId: plan.standard.id,
    targetVersion: plan.standard.version,
    inputDigest: dossierDigest,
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

/**
 * Impure Appraisal entry: freeze the Dossier, refuse to call judges when required context is absent,
 * sample every authorized profile, record all attempts, then call pure `appraise`.
 */
export async function runAppraisal(plan: AppraisalPlan, dossier: Dossier, port: JudgePort): Promise<AppraisalReport> {
  const planIssues = validateAppraisalPlan(plan)
  if (Array.isArray(planIssues)) {
    throw new CanonProofError("INVALID_PLAN", `Appraisal plan is invalid: ${planIssues.map((issue) => `${issue.path}: ${issue.message}`).join("; ")}`)
  }
  const frozenDossier = normalizeDossier(dossier)
  const presentKinds = new Set(frozenDossier.context.parts.map((part) => part.kind))
  const missingContext = plan.standard.context.filter((kind) => !presentKinds.has(kind))
  if (missingContext.length > 0) {
    return missingContextReport(plan, frozenDossier.digest, missingContext)
  }

  const attempts: Attempt[] = []
  const criterion = appraisalCriterion(plan.standard)
  for (const profile of plan.judges) {
    for (let sampleIndex = 0; sampleIndex < plan.standard.tolerance.samplesPerJudge; sampleIndex += 1) {
      const effectiveProfile = profileForSample(profile, sampleIndex)
      const request = {
        kind: "appraisal",
        profile: effectiveProfile,
        standard: criterion,
        dossier: frozenDossier,
        sampleIndex,
      } as const
      const requestDigest = canonicalDigest(request)
      const call = await callJudgePort(port, request)
      const seed = effectiveProfile.params?.seed
      if (!call.ok) {
        attempts.push(invalidAttempt(plan, frozenDossier.digest, effectiveProfile, sampleIndex, requestDigest, call.failure))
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
        attempts.push(invalidAttempt(plan, frozenDossier.digest, effectiveProfile, sampleIndex, requestDigest, "version_drift", rawDigest, actualModelVersion, rawOutput))
        continue
      }
      const parsed = parseAppraisalOutput(rawOutput === undefined ? raw : rawOutput, plan.standard, frozenDossier)
      if (!parsed.ok) {
        attempts.push(invalidAttempt(plan, frozenDossier.digest, effectiveProfile, sampleIndex, requestDigest, parsed.failure, rawDigest, actualModelVersion, rawOutput))
        continue
      }
      const reading: Reading = {
        targetKind: "appraisal",
        standardId: plan.standard.id,
        standardVersion: plan.standard.version,
        dossierDigest: frozenDossier.digest,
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
  return deepFreeze(appraise(plan, frozenDossier.digest, attempts))
}
