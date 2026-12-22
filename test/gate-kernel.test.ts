import test from "node:test"
import assert from "node:assert/strict"
import {
  conditionLabel,
  defineRulebook,
  defineSchema,
  evaluate,
  ruleDependencyTokens,
  verify,
  type Case,
  type Condition,
  type Rule,
} from "../src/index.js"

const schema = defineSchema([
  { id: "named_model", type: "boolean" },
  { id: "release_action", type: "enum", enumValues: ["new_model", "patch", "ui_update"] },
  { id: "title", type: "string" },
  { id: "score", type: "number" },
  { id: "owner_announcement", type: "boolean" },
])

function baseRule(overrides: Partial<Rule> = {}): Rule {
  return {
    id: "R-1",
    version: "1",
    intent: "Include a named model release that is an official owner announcement.",
    requires: ["named_model", "release_action", "title"],
    optional: [],
    all: [
      { fact: "named_model", op: "eq", value: true },
      { fact: "release_action", op: "in", value: ["new_model", "patch"] },
      { fact: "title", op: "matches", value: "^Release" },
    ],
    any: [],
    none: [],
    ...overrides,
  }
}

function observed(facts: Record<string, unknown>): Case {
  const record: Case["facts"] = {}
  for (const [id, value] of Object.entries(facts)) record[id] = { status: "observed", value }
  return { id: "case-1", facts: record }
}

test("Gate passes only on a complete positive proof", () => {
  const verdict = verify(baseRule(), observed({ named_model: true, release_action: "new_model", title: "Release 2" }))
  assert.equal(verdict.status, "pass")
  assert.deepEqual(verdict.missing, [])
  assert.deepEqual(verdict.unresolved, [])
  assert.equal(verdict.checks.length, 3)
  assert.deepEqual(verdict.checks.map((check) => check.result), [true, true, true])
  assert.deepEqual(verdict.checks.map((check) => check.cond), [
    "named_model|eq|true",
    'release_action|in|["new_model","patch"]',
    'title|matches|"^Release"',
  ])
})

test("missing required facts stop at phase 1 and never fail even when another condition is false", () => {
  const verdict = verify(baseRule(), observed({ named_model: false, title: "Release 2" }))
  assert.equal(verdict.status, "unknown")
  assert.deepEqual(verdict.missing, ["release_action"])
  assert.deepEqual(verdict.unresolved, [])
  assert.deepEqual(verdict.checks, [])
})

test("unresolved required tokens stop at phase 1 and are distinct from missing", () => {
  const caseRecord: Case = {
    id: "case-u",
    facts: {
      named_model: { status: "observed", value: false },
      release_action: { status: "unresolved" },
      title: { status: "observed", value: "Release 2" },
    },
  }
  const verdict = verify(baseRule(), caseRecord)
  assert.equal(verdict.status, "unknown")
  assert.deepEqual(verdict.missing, [])
  assert.deepEqual(verdict.unresolved, ["release_action"])
  assert.deepEqual(verdict.checks, [])
})

test("phase 1 enumerates missing required tokens and every unresolved referenced token", () => {
  const rule = baseRule({
    requires: ["named_model", "release_action", "title", "score"],
    optional: ["owner_announcement"],
    all: [
      { fact: "named_model", op: "eq", value: true },
      { fact: "release_action", op: "present" },
      { fact: "title", op: "present" },
      { fact: "score", op: "present" },
      { fact: "owner_announcement", op: "eq", value: true },
    ],
  })
  const verdict = verify(rule, {
    id: "c",
    facts: {
      named_model: { status: "observed", value: false },
      release_action: { status: "unresolved" },
      title: { status: "observed", value: "x" },
      owner_announcement: { status: "unresolved" },
    },
  })
  assert.equal(verdict.status, "unknown")
  assert.deepEqual(verdict.missing, ["score"])
  assert.deepEqual(verdict.unresolved, ["release_action", "owner_announcement"])
  assert.deepEqual(verdict.checks, [])
})

test("an optional token no condition uses is inert: not a dependency, not reported unresolved", () => {
  const rule = baseRule({
    requires: ["named_model"],
    optional: ["owner_announcement"],
    all: [{ fact: "named_model", op: "present" }],
  })
  assert.deepEqual(ruleDependencyTokens(rule), ["named_model"])
  const verdict = verify(rule, {
    id: "c",
    facts: {
      named_model: { status: "observed", value: true },
      owner_announcement: { status: "unresolved" },
    },
  })
  assert.equal(verdict.status, "pass")
  assert.deepEqual(verdict.unresolved, [])
  assert.deepEqual(verdict.checks.map((check) => check.via), ["named_model"])
})

test("optional missing is closed-world false; optional unresolved stays unknown", () => {
  const rule = baseRule({
    optional: ["owner_announcement"],
    all: [
      { fact: "named_model", op: "eq", value: true },
      { fact: "release_action", op: "present" },
      { fact: "title", op: "present" },
      { fact: "owner_announcement", op: "eq", value: true },
    ],
  })
  const missing = verify(rule, observed({ named_model: true, release_action: "new_model", title: "Release" }))
  assert.equal(missing.status, "fail")
  assert.equal(missing.checks.at(-1)?.result, false)

  const unresolved = verify(rule, {
    id: "c",
    facts: {
      named_model: { status: "observed", value: true },
      release_action: { status: "observed", value: "new_model" },
      title: { status: "observed", value: "Release" },
      owner_announcement: { status: "unresolved" },
    },
  })
  assert.equal(unresolved.status, "unknown")
  assert.deepEqual(unresolved.unresolved, ["owner_announcement"])
  assert.equal(unresolved.checks.at(-1)?.result, "unknown")
})

test("within phase 2 fail outranks an optional unresolved token", () => {
  const rule = baseRule({
    optional: ["owner_announcement"],
    all: [
      { fact: "named_model", op: "eq", value: false },
      { fact: "release_action", op: "present" },
      { fact: "title", op: "present" },
      { fact: "owner_announcement", op: "eq", value: true },
    ],
  })
  const verdict = verify(rule, {
    id: "c",
    facts: {
      named_model: { status: "observed", value: true },
      release_action: { status: "observed", value: "new_model" },
      title: { status: "observed", value: "Release" },
      owner_announcement: { status: "unresolved" },
    },
  })
  assert.equal(verdict.status, "fail")
  assert.deepEqual(verdict.unresolved, ["owner_announcement"])
  assert.equal(verdict.checks.find((check) => check.cond === "named_model|eq|false")?.result, false)
  assert.equal(verdict.checks.find((check) => check.cond === "owner_announcement|eq|true")?.result, "unknown")
})

test("Kleene OR: one true branch passes, all false fails, unknown blocks until a branch is true", () => {
  const rule = baseRule({
    requires: ["named_model"],
    optional: ["owner_announcement"],
    all: [{ fact: "named_model", op: "eq", value: true }],
    any: [
      [{ fact: "owner_announcement", op: "eq", value: true }],
      [{ fact: "named_model", op: "present" }],
    ],
  })
  const pass = verify(rule, observed({ named_model: true }))
  assert.equal(pass.status, "pass")

  const unknown = verify(rule, {
    id: "c",
    facts: {
      named_model: { status: "observed", value: true },
      owner_announcement: { status: "unresolved" },
    },
  })
  assert.equal(unknown.status, "pass")
  assert.deepEqual(unknown.unresolved, ["owner_announcement"])

  const blocked = verify(
    baseRule({
      requires: ["named_model"],
      optional: ["owner_announcement"],
      all: [{ fact: "named_model", op: "eq", value: true }],
      any: [[{ fact: "owner_announcement", op: "eq", value: true }]],
    }),
    {
      id: "c",
      facts: {
        named_model: { status: "observed", value: true },
        owner_announcement: { status: "unresolved" },
      },
    },
  )
  assert.equal(blocked.status, "unknown")

  const fail = verify(
    baseRule({
      requires: ["named_model"],
      optional: ["owner_announcement"],
      all: [{ fact: "named_model", op: "eq", value: true }],
      any: [
        [{ fact: "owner_announcement", op: "eq", value: true }],
        [{ fact: "named_model", op: "eq", value: false }],
      ],
    }),
    observed({ named_model: true }),
  )
  assert.equal(fail.status, "fail")
})

test("none exclusions fail on true and remain unknown on unresolved", () => {
  const rule = baseRule({
    requires: ["named_model"],
    optional: ["owner_announcement"],
    all: [{ fact: "named_model", op: "present" }],
    none: [{ fact: "owner_announcement", op: "eq", value: true }],
  })
  assert.equal(verify(rule, observed({ named_model: true, owner_announcement: true })).status, "fail")
  assert.equal(verify(rule, observed({ named_model: true, owner_announcement: false })).status, "pass")
  const unknown = verify(rule, {
    id: "c",
    facts: {
      named_model: { status: "observed", value: true },
      owner_announcement: { status: "unresolved" },
    },
  })
  assert.equal(unknown.status, "unknown")
  assert.equal(unknown.checks.at(-1)?.result, "unknown")
})

test("Kleene AND inside an any branch: true and unknown is unknown, not true", () => {
  const rule = baseRule({
    requires: ["named_model"],
    optional: ["owner_announcement"],
    all: [{ fact: "named_model", op: "present" }],
    any: [
      [
        { fact: "named_model", op: "eq", value: true },
        { fact: "owner_announcement", op: "eq", value: true },
      ],
    ],
  })
  const caseRecord: Case = {
    id: "c",
    facts: {
      named_model: { status: "observed", value: true },
      owner_announcement: { status: "unresolved" },
    },
  }
  const blocked = verify(rule, caseRecord)
  assert.equal(blocked.status, "unknown")
  assert.deepEqual(blocked.checks.map((check) => check.result), [true, true, "unknown"])

  // A separate fully true branch satisfies the OR even while the mixed branch stays unknown.
  const withFallback = verify(
    baseRule({
      requires: ["named_model"],
      optional: ["owner_announcement"],
      all: [{ fact: "named_model", op: "present" }],
      any: [
        [
          { fact: "named_model", op: "eq", value: true },
          { fact: "owner_announcement", op: "eq", value: true },
        ],
        [{ fact: "named_model", op: "eq", value: true }],
      ],
    }),
    caseRecord,
  )
  assert.equal(withFallback.status, "pass")
})

test("evaluate supports closed operators and treats missing as closed-world false", () => {
  const c = observed({ score: 10, title: "Release notes", release_action: "patch", named_model: true })
  const cases: [Condition, boolean | "unknown"][] = [
    [{ fact: "score", op: "gte", value: 10 }, true],
    [{ fact: "score", op: "lte", value: 9 }, false],
    [{ fact: "score", op: "neq", value: 9 }, true],
    [{ fact: "title", op: "matches", value: "notes$" }, true],
    [{ fact: "release_action", op: "in", value: ["patch"] }, true],
    [{ fact: "named_model", op: "present" }, true],
    [{ fact: "missing_token", op: "eq", value: true }, false],
  ]
  for (const [condition, expected] of cases) assert.equal(evaluate(condition, c), expected)
  assert.equal(evaluate({ fact: "score", op: "gte", value: 1 }, { id: "c", facts: { score: { status: "unresolved" } } }), "unknown")
  assert.equal(conditionLabel({ fact: "score", op: "lte", value: 10 }), "score|lte|10")
})

test("rulebook batch verification reports byRule and global missing/unresolved unions", () => {
  const schema2 = defineSchema([
    { id: "a", type: "boolean" },
    { id: "b", type: "boolean" },
    { id: "c", type: "boolean" },
  ])
  const r1: Rule = {
    id: "R-1",
    version: "1",
    intent: "A is true.",
    requires: ["a", "b"],
    all: [{ fact: "a", op: "eq", value: true }],
    any: [],
    none: [],
  }
  const r2: Rule = {
    id: "R-2",
    version: "1",
    intent: "A is true unless C blocks.",
    requires: ["a"],
    optional: ["c"],
    all: [{ fact: "a", op: "eq", value: true }],
    any: [],
    none: [{ fact: "c", op: "eq", value: true }],
  }
  const rulebook = defineRulebook(schema2, [r1, r2])
  const batch = rulebook.verify({
    id: "case",
    facts: { a: { status: "observed", value: true }, b: { status: "unresolved" }, c: { status: "unresolved" } },
  })
  assert.equal(batch.byRule["R-1"]?.status, "unknown")
  assert.equal(batch.byRule["R-2"]?.status, "unknown")
  assert.deepEqual(batch.missingGlobal, [])
  assert.deepEqual(batch.unresolvedGlobal, ["b", "c"])
  assert.equal(Object.isFrozen(batch), true)
  assert.equal(Object.isFrozen(batch.byRule["R-1"]), true)
})
