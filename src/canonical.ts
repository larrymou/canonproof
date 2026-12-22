import { createHash } from "node:crypto"
import { CanonProofError } from "./errors.js"

/**
 * Canonical JSON for CanonProof records:
 * - object keys sorted by UTF-16 code unit (Array.prototype.sort);
 * - `undefined` object properties omitted, as JSON.stringify does;
 * - only finite numbers, strings, booleans, null, arrays and plain objects;
 * - no -0 (serialized as 0); no NaN/Infinity, bigint, functions, symbols, dates or class instances.
 */
export function canonicalize(value: unknown): string {
  return encode(value, new Set<object>())
}

function encode(value: unknown, seen: Set<object>): string {
  if (value === null) return "null"
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false"
    case "string":
      return JSON.stringify(value)
    case "number":
      if (!Number.isFinite(value)) {
        throw new CanonProofError("NON_CANONICAL_VALUE", "Canonical records cannot contain non-finite numbers")
      }
      return JSON.stringify(Object.is(value, -0) ? 0 : value)
    case "undefined":
      throw new CanonProofError("NON_CANONICAL_VALUE", "Undefined is not a canonical value")
    case "object": {
      if (seen.has(value)) {
        throw new CanonProofError("NON_CANONICAL_VALUE", "Canonical records cannot contain cycles")
      }
      seen.add(value)
      try {
        if (Array.isArray(value)) {
          const items: string[] = []
          for (let i = 0; i < value.length; i += 1) {
            const item = value[i]
            if (item === undefined) {
              throw new CanonProofError("NON_CANONICAL_VALUE", "Canonical arrays cannot contain undefined")
            }
            items.push(encode(item, seen))
          }
          return `[${items.join(",")}]`
        }
        const proto: unknown = Object.getPrototypeOf(value)
        if (proto !== Object.prototype && proto !== null) {
          throw new CanonProofError("NON_CANONICAL_VALUE", "Canonical records must use plain objects")
        }
        const record = value as Record<string, unknown>
        const keys = Object.keys(record).sort()
        const fields: string[] = []
        for (const key of keys) {
          const item = record[key]
          if (item === undefined) continue
          fields.push(`${JSON.stringify(key)}:${encode(item, seen)}`)
        }
        return `{${fields.join(",")}}`
      } finally {
        seen.delete(value)
      }
    }
    default:
      throw new CanonProofError("NON_CANONICAL_VALUE", `Canonical records cannot contain ${typeof value}`)
  }
}

/** SHA-256 over the canonical JSON encoding. */
export function canonicalDigest(value: unknown): string {
  return `sha256:${createHash("sha256").update(canonicalize(value), "utf8").digest("hex")}`
}

/** Freeze plain data deeply; returns the same reference for convenient expression use. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
  }
  return value
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Assign an own enumerable data property safely, including keys such as "__proto__". */
export function setOwn<T>(record: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(record, key, { value, writable: true, enumerable: true, configurable: true })
}

/** JSON round-trip through the canonical form. Useful for detached, frozen records. */
export function canonicalClone<T>(value: T): T {
  return JSON.parse(canonicalize(value)) as T
}
