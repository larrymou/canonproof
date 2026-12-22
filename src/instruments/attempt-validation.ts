import { canonicalClone, canonicalDigest, isPlainObject } from "../canonical.js"
import { CanonProofError } from "../errors.js"
import type { EvidenceRef } from "./evidence.js"
import { validateEvidenceRefShape } from "./evidence.js"
import { INVALID_FAILURES, type InvalidFailure } from "./judge.js"
import type { ArtifactRef } from "./judge.js"

export function malformedAttempt(message: string): never {
  throw new CanonProofError("MALFORMED_ATTEMPT", message)
}

export function assertRecord(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (!isPlainObject(value)) malformedAttempt(`${label} must be a plain object`)
}

export function assertOnlyKeys(record: Record<string, unknown>, allowed: readonly string[], label: string): void {
  for (const key of Object.keys(record)) {
    if (!allowed.includes(key)) malformedAttempt(`${label} has unexpected field: ${key}`)
  }
}

export function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value === "") malformedAttempt(`${label} must be a non-empty string`)
}

export function assertCanonicalDigest(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || !/^sha256:[0-9a-f]{64}$/.test(value)) {
    malformedAttempt(`${label} must be a canonical sha256 digest`)
  }
}

export function assertOptionalDigest(value: unknown, label: string): void {
  if (value !== undefined) assertCanonicalDigest(value, label)
}

export function assertArtifactRef(value: unknown, label: string): asserts value is ArtifactRef {
  assertRecord(value, label)
  assertOnlyKeys(value, ["id", "version", "digest"], label)
  assertNonEmptyString(value.id, `${label}.id`)
  assertNonEmptyString(value.version, `${label}.version`)
  assertCanonicalDigest(value.digest, `${label}.digest`)
}

export function assertFailure(value: unknown, label: string): asserts value is InvalidFailure {
  if (typeof value !== "string" || !INVALID_FAILURES.includes(value as InvalidFailure)) {
    malformedAttempt(`${label} must be a declared failure kind`)
  }
}

export function assertSampleIndex(value: unknown, samplesPerJudge: number, label: string): asserts value is number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) >= samplesPerJudge) {
    malformedAttempt(`${label} must be an integer in [0, ${samplesPerJudge - 1}]`)
  }
}

export function assertSeedMatches(value: unknown, expected: string | number | undefined, label: string): void {
  if (expected === undefined) {
    if (value !== undefined) malformedAttempt(`${label} is present but the planned profile has no seed`)
  } else if (value !== expected) {
    malformedAttempt(`${label} does not match the declared per-sample seed`)
  }
}

export function assertOptionalActualModelVersion(value: unknown, label: string): void {
  if (value !== undefined && (typeof value !== "string" || value.trim() === "")) {
    malformedAttempt(`${label} must be a non-empty string when present`)
  }
}

export function assertEvidenceShape(value: unknown, requireAtLeastOne: boolean, label: string): EvidenceRef[] {
  const result = validateEvidenceRefShape(value, requireAtLeastOne)
  if (!result.ok) malformedAttempt(`${label}: ${result.message}`)
  return result.refs
}

/**
 * Validate a raw-output commitment and return its canonical preimage.
 * Successful readings must carry a preimage whose canonical digest equals rawDigest.
 * Invalid attempts may omit the commitment; if either half is present, both must agree.
 */
export function normalizeRawCommitment(
  rawDigest: unknown,
  rawOutput: unknown,
  label: string,
  required: boolean,
): { rawDigest: string; rawOutput?: unknown } | undefined {
  if (!required && rawDigest === undefined) {
    if (rawOutput !== undefined) malformedAttempt(`${label}.rawOutput is present without rawDigest`)
    return undefined
  }
  assertCanonicalDigest(rawDigest, `${label}.rawDigest`)
  if (rawOutput === undefined) {
    malformedAttempt(`${label}.rawOutput is required as the preimage of rawDigest`)
  }
  let computed: string
  try {
    computed = canonicalDigest(rawOutput)
  } catch {
    malformedAttempt(`${label}.rawOutput must be canonicalizable provider output`)
  }
  if (computed !== rawDigest) {
    malformedAttempt(`${label}.rawDigest does not match the canonical digest of rawOutput`)
  }
  return { rawDigest, rawOutput: canonicalClone(rawOutput) }
}
