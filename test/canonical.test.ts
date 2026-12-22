import test from "node:test"
import assert from "node:assert/strict"
import {
  CanonProofError,
  canonicalDigest,
  canonicalize,
  deepFreeze,
  defineSchema,
  defineRulebook,
  isValid,
  validateTokens,
  type TokenDef,
} from "../src/index.js"

test("canonicalize sorts keys, omits undefined properties and normalizes -0", () => {
  assert.equal(canonicalize({ b: 1, a: [true, null, "x"], c: undefined }), '{"a":[true,null,"x"],"b":1}')
  assert.equal(canonicalize(-0), "0")
  assert.equal(canonicalize({ z: { b: 2, a: 1 }, a: 0 }), '{"a":0,"z":{"a":1,"b":2}}')
})

test("canonicalDigest is SHA-256 over the canonical form and stable across insertion order", () => {
  const first = canonicalDigest({ b: 1, a: [true, null, "x"] })
  const second = canonicalDigest({ a: [true, null, "x"], b: 1 })
  assert.equal(first, second)
  assert.match(first, /^sha256:[0-9a-f]{64}$/)
  // Known SHA-256 of {"a":[true,null,"x"],"b":1}
  assert.equal(first, "sha256:54a65415ad370228851a1da4b31b6fd42dc58b19a50d35cae759325f7388ce64")
})

test("canonicalize rejects values outside the canonical data model", () => {
  assert.throws(() => canonicalize({ x: Number.NaN }), CanonProofError)
  assert.throws(() => canonicalize({ x: Number.POSITIVE_INFINITY }), CanonProofError)
  assert.throws(() => canonicalize({ x: 1n }), CanonProofError)
  assert.throws(() => canonicalize(new Date()), CanonProofError)
  const cyclic: Record<string, unknown> = {}
  cyclic.self = cyclic
  assert.throws(() => canonicalize(cyclic), CanonProofError)
  assert.throws(() => canonicalize([undefined]), CanonProofError)
})

test("deepFreeze freezes nested records and arrays", () => {
  const value = deepFreeze({ nested: { list: [1, 2] } })
  assert.equal(Object.isFrozen(value), true)
  assert.equal(Object.isFrozen(value.nested), true)
  assert.equal(Object.isFrozen(value.nested.list), true)
})

test("schema normalization makes sugar and explicit agreement conditions digest-identical", () => {
  const base = {
    id: "flag",
    type: "boolean" as const,
    source: "llm" as const,
    question: "Is the flag present?",
    evidence: ["notice"],
  }
  const sugar: TokenDef[] = [
    {
      ...base,
      resolution: { id: "p", version: "1", samplesPerJudge: 3, minValid: 2, agreement: ["unanimous" as const] },
    },
  ]
  const explicit: TokenDef[] = [
    {
      ...base,
      resolution: {
        id: "p",
        version: "1",
        samplesPerJudge: 3,
        minValid: 2,
        agreement: [{ stat: "agreement", op: "gte" as const, value: 1 }],
      },
    },
  ]
  assert.equal(defineSchema(sugar).digest, defineSchema(explicit).digest)
  assert.equal(isValid(validateTokens(sugar)), true)
})

test("rulebook digest is stable and verdicts bind it", () => {
  const schema = defineSchema([{ id: "ready", type: "boolean" }])
  const rule = {
    id: "R-1",
    version: "1",
    intent: "The record is ready.",
    requires: ["ready"],
    all: [{ fact: "ready", op: "eq" as const, value: true }],
    any: [],
    none: [],
  }
  const a = defineRulebook(schema, [rule])
  const b = defineRulebook(schema, [{ ...rule, optional: [] }])
  assert.equal(a.digest, b.digest)
  const verdict = a.verifyOne("R-1", { id: "c", facts: { ready: { status: "observed", value: true } } })
  assert.equal(verdict.status, "pass")
  assert.equal(verdict.rulebookDigest, a.digest)
  assert.throws(() => a.verifyOne("missing", { id: "c", facts: {} }), CanonProofError)
})

test("dynamic identifiers are stored as own properties even when they shadow Object.prototype", () => {
  const schema = defineSchema([{ id: "__proto__", type: "boolean" }])
  assert.equal(Object.hasOwn(schema.tokens, "__proto__"), true)
  assert.equal(schema.tokens["__proto__"]?.id, "__proto__")
  const rule = {
    id: "__proto__",
    version: "1",
    intent: "The shadowing token is present.",
    requires: ["__proto__"],
    all: [{ fact: "__proto__", op: "present" as const }],
    any: [],
    none: [],
  }
  const book = defineRulebook(schema, [rule])
  const batch = book.verify({ id: "c", facts: { ["__proto__"]: { status: "observed", value: true } } })
  assert.equal(Object.hasOwn(batch.byRule, "__proto__"), true)
  assert.equal(batch.byRule["__proto__"]?.status, "pass")
})
