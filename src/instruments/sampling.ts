import { canonicalDigest } from "../canonical.js"
import {
  JudgeRefusalError,
  JudgeTimeoutError,
  JudgeTransportError,
  type JudgePort,
  type JudgeProfile,
  type JudgeRequest,
  type JudgeResponse,
} from "./judge.js"

export type PortCallResult =
  | { ok: true; response: JudgeResponse }
  | { ok: false; failure: "refused" | "timeout" | "transport_error"; message: string }

/** Call the injected port and classify thrown adapter errors without treating them as negative findings. */
export async function callJudgePort(port: JudgePort, request: JudgeRequest): Promise<PortCallResult> {
  try {
    const response = await port.read(request)
    if (response === null || typeof response !== "object" || !("output" in response)) {
      return { ok: false, failure: "transport_error", message: "JudgePort returned a malformed response envelope" }
    }
    return { ok: true, response }
  } catch (error) {
    if (error instanceof JudgeRefusalError) return { ok: false, failure: "refused", message: error.message }
    if (error instanceof JudgeTimeoutError) return { ok: false, failure: "timeout", message: error.message }
    if (error instanceof JudgeTransportError) return { ok: false, failure: "transport_error", message: error.message }
    const candidate = error as { failure?: unknown; name?: unknown; message?: unknown } | null
    const failure = candidate?.failure
    if (failure === "refused" || failure === "timeout" || failure === "transport_error") {
      return { ok: false, failure, message: String(candidate?.message ?? failure) }
    }
    if (candidate?.name === "AbortError" || candidate?.name === "TimeoutError") {
      return { ok: false, failure: "timeout", message: String(candidate?.message ?? "Judge timed out") }
    }
    return { ok: false, failure: "transport_error", message: error instanceof Error ? error.message : String(error) }
  }
}

/** Digest of raw provider output when it is canonicalizable. */
export function rawOutputDigest(raw: unknown): string | undefined {
  try {
    return canonicalDigest(raw)
  } catch {
    return undefined
  }
}

/** True when the provider reports a runtime model version different from the pinned one. */
export function isModelVersionDrift(profile: JudgeProfile, actualModelVersion: string | undefined): boolean {
  return (
    profile.kind === "model" &&
    actualModelVersion !== undefined &&
    profile.modelVersion !== undefined &&
    actualModelVersion !== profile.modelVersion
  )
}

/**
 * Effective seed for one planned draw. The profile's seed is a base, never the same
 * provider seed for every sample. The mapping is deterministic and public so records
 * can be replayed and checked; model profiles without a base seed still receive a
 * stable per-sample seed.
 */
export function deriveSampleSeed(profile: JudgeProfile, sampleIndex: number): string | number | undefined {
  if (profile.kind !== "model") return profile.params?.seed
  if (!Number.isInteger(sampleIndex) || sampleIndex < 0) {
    throw new RangeError("sampleIndex must be a non-negative integer")
  }
  const material = canonicalDigest({
    schedule: "canonproof.sample-seed",
    scheduleVersion: 1,
    profileId: profile.id,
    profileVersion: profile.version,
    baseSeed: profile.params?.seed ?? null,
    sampleIndex,
  })
  // OpenAI-compatible APIs conventionally accept a 32-bit integer seed.
  return Number.parseInt(material.slice("sha256:".length, "sha256:".length + 8), 16)
}

/** Return the instrument profile for one draw, carrying its effective seed. */
export function profileForSample(profile: JudgeProfile, sampleIndex: number): JudgeProfile {
  if (profile.kind !== "model") return profile
  const seed = deriveSampleSeed(profile, sampleIndex)
  const effective: JudgeProfile = { ...profile, params: { ...(profile.params ?? {}) } }
  if (seed !== undefined) effective.params!.seed = seed
  return effective
}
