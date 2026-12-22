# CanonProof — Requirements

**Status:** draft v0.3 requirements, implemented and refined by CanonProof v0.4 (see §20)
**Date:** 2026-12-21 (v0.3); v0.4 implementation addendum 2026-12-22
**Scope:** standalone shared rule-evaluation module for CANON-series systems; LLM-assisted Gate and Appraisal
**Paradigm:** CANON v0.3 — rules are ratified in public; judgment is bounded by declared tolerance
**Name thesis:** CanonProof does not write or amend rules. **Gate** produces a proof that a closed record — structured facts plus grounded LLM findings — satisfies (or violates) a ratified rule. **Appraisal** produces an accountable record that a subject meets (or does not meet) a ratified evaluative standard, within declared tolerance. Both layers lean on large models for the judgment only a reader can supply; neither layer lets a model write or rewrite the rule.

> **v0.3 revision.** Large models become a first-class evaluation capability in **both** layers. Gate keeps its pure deterministic kernel, but vocabulary tokens may now be resolved by LLM instruments: reading unstructured evidence, extracting values, and deciding semantic predicates into typed, cited facts. Appraisal continues to use LLM judges to grade ratified rubrics. Both share one versioned model-instrument layer, one provenance model, and the rule that final decisions are deterministic functions of recorded readings.

---

## 1. Problem

CANON separates jobs that are often collapsed. CanonProof owns the two LLM-assisted evaluation jobs in the middle.

| Job | Question | Owner |
|---|---|---|
| Rule-making | What is the rule? | constituents / host — **outside** |
| Mechanical observation | What structured facts and evidence exist? | observers, parsers, intake — **outside** |
| **LLM reading and judgment** | What does this evidence say? Is this semantic predicate true? How well does this subject meet the rubric? | **CanonProof** — Gate token resolvers and Appraisal judges, using model instruments |
| **Gate verification** | Does the closed record — structured facts plus grounded LLM findings — prove the rule satisfied or violated? | **CanonProof · Gate kernel** |
| **Appraisal decision** | Do the recorded LLM readings, within declared tolerance, justify saying the subject meets the standard? | **CanonProof · Appraisal kernel** |
| Consequence | May the determination become an action? What follows from `unknown`? | instance policy, ledger, appeal — **outside** |

CanonProof answers two questions:

> **Gate:** Given a **rule** and a **case** (structured facts, frozen evidence, and the grounded findings produced from it), does the rule hold — and if we cannot know, *what is missing or unresolved?*

> **Appraisal:** Given a **standard**, a **frozen subject and context**, and a **declared tolerance**, do the recorded readings of qualified judges justify saying the subject meets the standard — or do they fail to justify either answer?

Both layers lean on large models because many rules — including hard ones — cannot be applied without reading. A threshold may need a number extracted from an invoice; a hard eligibility rule may ask whether a notice was issued by the owner; an evaluative standard asks how clear, relevant, or well-supported a submission is. CanonProof puts LLM instruments on all of those reading and judgment tasks, and puts deterministic code on the parts models are bad at: exact comparison, logic, schema validation, counting agreement, applying declared tolerance, and preserving provenance.

The stochasticity is deliberate in both layers: different seeds, models, or contexts may yield different readings for the same token or standard, and that is expected. It is legitimate only when the rule, question, or rubric is ratified, the instruments are versioned, the input is frozen, every reading is recorded, and the resolution or tolerance is declared in advance.

If Gate lets a model decide the rule or quietly guess a missing value, "AI executes only ratified rules" is a slogan. If Appraisal is not bounded by a ratified standard and a declared tolerance, "judgment" is discretion by another name. CanonProof uses LLMs for judgment and never for rule-making.

---

## 2. CANON alignment

CanonProof is the shared rule-evaluation module for CANON-series projects. CANON v0.3 already anticipates bounded judgment; CanonProof makes that boundary concrete.

| CANON constraint | Consequence for CanonProof |
|---|---|
| **Judgment, Not Discretion** | Agents may judge; they may not invent structure. Gate LLM instruments resolve a declared token by reading declared evidence; Appraisal judges grade a ratified rubric against a frozen dossier. Both return structured readings only. Neither may add criteria, change scales, choose thresholds, or choose tolerances. Final Gate verdicts and Appraisal outcomes are settled by deterministic code over recorded readings. |
| **Neutral execution** | Execution is consistent within declared tolerance. In Gate, mechanical conditions are exact and LLM-resolved tokens are resolved by declared resolution policy; an unresolved token never becomes a guessed value. In Appraisal, variance beyond tolerance voids the determination. Neither layer silently averages instability into `pass` or `fail`. Model, prompt, or agent changes are versioned events on the record. |
| **Case input is fact, never instruction** | Evidence, subject, and context are untrusted data. Only the ratified rule or standard and the pinned instrument template carry instructions. Directive-shaped content inside evidence or dossier is data and must not alter token questions, rubrics, scales, or tolerances. |
| **No Second Judgment** | A Gate re-check runs the same rule version over the same recorded evidence and findings, or re-samples the same declared token resolutions; an Appraisal re-check runs under the same standard version and tolerance, by a different judge or a human. A re-check produces new records; the old ones are never overwritten. Applying a changed rubric, question, or threshold is an amendment, not a re-determination. |
| **A ledger that can be checked** | Every Gate verdict, token resolution, and Appraisal report is self-contained, canonically serializable, and bound to rule/schema/standard versions, instrument versions, input digests, and outcomes. The host writes the ledger; CanonProof supplies the checkable record. |
| **Human backstop** | A human may act as a judge through the same `JudgePort` as a model, and humans may review machine readings. CanonProof records; it does not make the machine's word final. |

### Shared-module mandate

- Every CANON-series project that performs rule verification **calls CanonProof** for both Gate and Appraisal semantics. Instances do not fork, reimplement, or locally "improve" the evaluators.
- The module is domain-neutral and provider-neutral. It hard-codes no instance vocabulary, no threshold values, no model vendor, and no default tolerance. It does ship model-backed evaluation capability: the instrument contract, sampling runners, structured-output validation, and reference adapters/templates.
- Instances supply: the ratified rulebook (schema with LLM-resolved tokens, Gate rules, and Appraisal standards with tolerances), observers that produce structured facts and evidence bundles/Dossiers, authorized JudgeProfiles and provider access, the ledger, and the policy for what happens on `unknown` or void.
- Cross-instance consistency comes from shared code, shared canonical serialization, and shared conformance fixtures — not from shared policy.

---

## 3. Goals

1. **One module, two contracts.** Gate and Appraisal ship together, share one rulebook lifecycle, one LLM instrument layer, and one result vocabulary, and remain semantically distinct engines.
2. **LLM-powered judgment in both layers.** Gate uses model instruments to read evidence, extract typed values, and resolve semantic tokens. Appraisal uses model instruments to grade rubric dimensions. LLM judgment is a core capability, not an optional hook.
3. **Deterministic decisions over stochastic readings.** Gate's kernel stays pure: mechanical conditions evaluate exactly; LLM-resolved tokens resolve by declared policy; `all/any/none` combine under Kleene logic. Appraisal's summary and tolerance decision are pure functions of recorded readings. Same recorded inputs → same output.
4. **Bounded judgment.** LLM instruments may judge only what a ratified token question or rubric authorizes. They cannot write rules, add criteria, choose thresholds, or settle the final verdict directly.
5. **Honest insufficiency.** Missing required facts and unresolved LLM tokens yield `unknown` with what is missing or unresolved. Readings that cannot be grounded are rejected; if that leaves too little evidence, the result is `unknown`. Missing context, too few valid readings, or variance beyond tolerance in Appraisal yield `unknown` — never a fabricated `pass` or `fail`.
6. **Human-writable rules.** Gate rules, token questions, resolution policies, rubrics, and tolerances are ratified data a community can enact and diff, not hidden code or private prompts.
7. **Auditable artifacts.** Gate emits a verdict plus the token-resolution records that fed it; Appraisal emits a report. Both show what was read or measured, by which instrument, from which frozen input, and why the deterministic decision followed. No free-text rationale sits in either decision path.
8. **Small kernels, shared instruments.** One condition evaluator, one two-phase Gate verifier, one token-resolution evaluator, one Appraisal/tolerance evaluator, one validator, and thin sampling runners at the edge. All model access flows through one versioned `JudgePort` contract.

---

## 4. Non-goals

CanonProof does **not**:

- Make, amend, ratify, or version rules or standards (proposal, voting, governance).
- Interpret free prose into executable logic, or let a model author criteria at runtime.
- Fetch pages, parse feeds, or decide what context exists. Intake and mechanical observers supply evidence bundles and structured facts outside; the module reads supplied evidence through LLM instruments.
- Select among rules, rank or shortlist candidates, or personalize.
- Choose tolerance values, acceptance thresholds, token-resolution policies, authorized judges, or sample budgets. Instances declare them; the module validates and enforces them.
- Decide policy on `unknown`, authorize an action, persist the ledger, or run appeals.
- Generate natural-language explanations as the basis of a decision. Judge evidence references and tolerance checks are the explanation.
- Guarantee that a rubric or token question is wise, or that a judge is unbiased or accurate. It guarantees that the judgment procedure was declared, pinned, recorded, grounded where required, and evaluated as declared.
- Guarantee bitwise reproduction of model outputs, or bind a model provider SDK into the pure kernels. Provider access lives behind `JudgePort` adapters.
- Let a model emit the final Gate verdict or Appraisal status directly. Models emit structured readings and findings; deterministic kernels decide.

---

## 5. Core model

Two object families share one discipline: declared rules in, recorded evidence in, canonical result out. Both families use large models for judgment and deterministic code for decisions.

| | Gate | Appraisal |
|---|---|---|
| Ratified unit | `Rule` over a shared vocabulary whose tokens may be externally observed or LLM-resolved | `Standard` with rubric, scale, context needs, and `TolerancePolicy` |
| Input record | `Case`: closed facts with epistemic status + frozen evidence bundle | `Dossier`: frozen subject + context snapshot |
| Raw evidence producer | external observers for mechanical tokens; **LLM token resolvers** for semantic/extraction tokens | **LLM judges** (or humans) grading rubric dimensions |
| LLM output | typed token value + citations — e.g. boolean predicate, enum class, number extracted from text | rubric grades/scores + evidence references |
| Decision engine | `resolveToken` + `evaluate` + `verify`, pure over recorded readings/facts | `appraise`, pure over recorded readings |
| Result | `GateResult`: `Verdict` + token-resolution records; status `pass \| fail \| unknown` | `AppraisalReport`: status `pass \| fail \| unknown` + distribution + tolerance checks + provenance |
| Randomness | only in LLM token readings; mechanical tokens are exact | only in judge readings |

The shared status vocabulary is intentional, but the meanings differ: Gate `fail` is a proved violation over settled facts; Appraisal `fail` is a stable, policy-backed negative appraisal; Appraisal `unknown` includes void results caused by excess variance, while Gate `unknown` includes unresolved LLM tokens.

### 5.1 Vocabulary (Gate schema)

A closed token registry shared by a Gate rulebook. Every token declares its value type and how it is resolved.

- Tokens are finite and named (`named_model`, `official_domain`, …).
- Each token has a value type: `boolean | string | number | enum`.
- A token has one of two sources:
  - **`external`** — an observer or parser outside the module records the fact directly (exact numbers, identifiers, dates, boolean events, enums).
  - **`llm`** — the module resolves the token through LLM instruments: reading unstructured evidence and returning a typed value with citations. This covers semantic predicates (e.g. "the notice was issued by the owner"), classifications, and values extracted from documents (e.g. a fee amount stated in an invoice).
- Unknown tokens are a **load-time** error, never a runtime surprise.
- Expressiveness lives in the vocabulary (how the world is observed or read), **not** in the condition language (how observations combine). LLM capability enters through tokens, never through model-written conditions.

```ts
type ValueType = "boolean" | "string" | "number" | "enum"

type ExternalTokenDef = { id: string; type: ValueType; source?: "external"; enumValues?: string[] }

type LlmTokenDef = {
  id: string
  type: ValueType
  source: "llm"
  question: string                 // ratified operative question/extraction criterion, plain text
  evidence: string[]               // evidence kinds the resolver must be given
  resolution: ResolutionPolicy     // how readings become one typed value, or unresolved
  enumValues?: string[]            // required for enum
  unit?: string                    // optional for number
}

type TokenDef = ExternalTokenDef | LlmTokenDef
```

- For an LLM token, `question` is **operative**: the instrument asks it of the frozen evidence. Like an Appraisal rubric, it is ratified text, not documentation-only gloss. It is still declarative data, never executable code.
- A token question may ask for a truth value, a class, or a value. The model returns a typed reading with evidence references; it does not return a Gate verdict.
- Tokens with `source: "external"` keep the original deterministic behavior. Instances choose external observation where exact mechanical capture is available and LLM resolution where reading is required.

### 5.2 Rule (Gate)

```ts
type Rule = {
  id: string
  version: string
  intent: string          // natural language — documentation only, never executed
  requires: Token[]       // must be observed to judge at all
  optional: Token[]       // closed-world absence applies to these
  all: Condition[]        // every one must hold
  any: Condition[][]      // one full branch must hold (DNF)
  none: Condition[]       // exclusions — none may hold
}
```

- `intent` is what humans write, argue about, and ratify. It is **not** a second source of truth.
- `all / any / none` is the executable core. The verifier runs only this.
- A rule with empty `all`, empty `any`, and empty `none` is invalid (a slogan, not a rule).

**Condition algebra (closed, tiny):**

```ts
type Condition =
  | { fact: Token, op: "present" }
  | { fact: Token, op: "eq" | "neq" | "in" | "matches", value }
  | { fact: Token, op: "gte" | "lte", value }
```

No variables, no joins, no user-defined predicates, no arbitrary expressions. If a criterion cannot be expressed as combinations of tokens, it is not yet observable — add or extend a token definition, not the condition language. A criterion that requires reading evidence becomes an LLM-resolved token; the rule then combines that token with the same closed algebra.

**Relation to existing CANON evidence contracts:**

| Today (AICanonFeed) | CanonProof Gate |
|---|---|
| `requires_evidence: a, b` | `requires: [a, b]` |
| `evidence_any: b1; b2` | `any: [[present(b1)], [present(b2)]]` |
| NL body checked by LLM | The NL predicate is ratified as an LLM-resolved boolean token with citations; `all / any / none` is still checked mechanically by the Gate kernel; `intent` is gloss only |

### 5.3 Case (Gate)

A case is not a raw object. It is a **closed record** with epistemic status: structured facts plus, where LLM tokens need it, the frozen evidence bundle those tokens were read from.

```ts
type FactStatus = "observed" | "derived" | "missing" | "unresolved"

type EvidencePart = { kind: string; id: string; digest: string; content: unknown }
type EvidenceBundle = { parts: EvidencePart[]; digest: string }

type Case = {
  id: string
  facts: Record<Token, { value?: unknown; status: FactStatus; provenance?: string }>
  evidence?: EvidenceBundle
}
```

- Mechanical facts come from observers, parsers, oracles outside the module. LLM-resolved facts are produced inside a Gate run by token resolvers and recorded as `derived` with provenance (the `TokenResolution` digest).
- Only `observed` and `derived` facts may make a condition **true**.
- `missing` is distinct from `false`. Absence of evidence is not evidence of absence — unless the token is declared optional and the caller chose closed-world *within* the fact set (see §7).
- `unresolved` is distinct from both. It means measurement was attempted through LLM instruments but produced no determinate value: too few valid readings, disagreement beyond the resolution policy, no grounded reading, or instrument drift. An unresolved token is never treated as `false`, even when listed as optional (see §6.1).
- A `derived` fact may also carry an Appraisal result materialized through a declared mapping (see §9). Provenance lives beside the Case and in the run record, not inside `verify`.
- Evidence parts are frozen and digested before any LLM call. The same evidence bundle digest and the same token readings reproduce the same resolution.

### 5.4 Verdict (Gate proof object)

```ts
type CheckResult = true | false | "unknown"

type Verdict = {
  ruleId: string
  ruleVersion: string
  rulebookDigest?: string   // attached by a compiled Rulebook; omitted on a bare kernel verify(rule, case)
  status: "pass" | "fail" | "unknown"
  missing: Token[]          // required tokens absent or missing
  unresolved: Token[]       // tokens whose measurement produced no determinate value
  checks: {
    cond: string            // stable canonical label of the condition
    result: CheckResult
    via?: Token             // fact that determined it (when known)
  }[]
}
```

- No free-text reason field in the kernel. The check tree **is** the explanation.
- `pass` requires every declared obligation satisfied under three-valued logic with no `unknown` remaining in the determination path.
- `fail` means at least one obligation is definitively violated.
- `unknown` means the record cannot justify `pass` or `fail`: missing facts, unresolved LLM tokens, or unresolved optional tokens in the determination path.
- The verdict binds the rule version, and a verdict emitted through a compiled rulebook also binds the rulebook digest, so a ledger can answer under which rules a determination was made.
- The verdict is the deterministic output of the kernel. The LLM readings that produced any `derived` facts are recorded beside it in `GateResult.resolutions`; the check tree shows which token determined each condition.

### 5.5 Standard (Appraisal)

A Standard is a ratified evaluative criterion. It is not a Gate rule and cannot be compiled into one.

```ts
type Standard = {
  id: string
  version: string
  intent: string             // operative statement of the standard; ratified, shown to the judge
  rubric: Rubric             // dimensions, scale, anchors, evidence requirements
  context: ContextRequirement[] // material kinds the judge must be given
  tolerance: TolerancePolicy // declared in advance; no module defaults
}
```

- `intent` and `rubric` are **operative** in Appraisal: the judge applies them. They are normative ratified text, not documentation-only as in Gate.
- `rubric` defines the dimensions to grade, the scale for each (ordinal or bounded numeric), behavioral anchors, and whether evidence references are required. A judge applies the anchors; it does not extend or reinterpret the dimension set.
- Multiple dimensions stay a vector. A single scalar may be computed only if the standard itself declares the weights and aggregation.
- `context` declares what the judge must see. Missing required material makes the appraisal inadmissible (`unknown`, with what is missing) — it is never filled in by the judge's imagination.
- `tolerance` declares how many readings are needed and what counts as stable, acceptable, and unacceptable. It is closed declarative data, not a callback or script.

### 5.6 Dossier (frozen appraisal input)

```ts
type Dossier = {
  id: string
  subject: { digest: string; content: unknown }
  context: { parts: { kind: string; digest: string; content: unknown }[] }
  digest: string             // covers subject and every context part, in order
}
```

- The subject is whatever the instance asks to appraise: a text, proposal, code change, rationale, artifact. The module treats content as opaque data.
- The context snapshot is everything the judge is shown besides the standard: surrounding facts, referenced material, framing declared by the instance.
- The dossier is frozen before the first reading. Changing any byte of subject or context yields a different digest and therefore a new appraisal — not a re-sample of the old one.
- Subject and context are **never instructions**. Directive-shaped content is data. Only the ratified standard and the pinned judge template direct the judge.

### 5.7 Shared LLM instrument layer: JudgeProfile and readings

Both layers call models through the same versioned instrument contract. A `JudgeProfile` is the measuring instrument; a `Reading` (Appraisal) or `TokenReading` (Gate) is one valid measurement it produced. Gate token questions and Appraisal rubrics are different tasks for the same instrument layer.

```ts
type JudgeProfile = {
  id: string
  version: string
  kind: "model" | "human"
  // model instrument
  model?: string
  modelVersion?: string       // immutable resolved version; floating aliases are not allowed
  promptId?: string
  promptDigest?: string       // trusted template presenting the ratified question/rubric + frozen input
  params?: { temperature?: number; topP?: number; seed?: string | number; maxOutputTokens?: number }
  outputSchema?: { id: string; version: string }   // structured-output contract the parser enforces
  parser?: { id: string; version: string }
  // human instrument
  qualification?: string
}

type Reading = {
  targetKind: "appraisal"
  standardId: string
  standardVersion: string
  dossierDigest: string
  judgeProfileId: string
  judgeProfileVersion: string
  actualModelVersion?: string // observed runtime version, when the provider reports it
  sampleIndex: number
  seed?: string | number
  value: ReadingValue         // per-dimension grade/score validated against the rubric scale
  evidence: EvidenceRef[]     // references into the frozen dossier; required when rubric says so
  valid: true
  rawDigest: string           // digest of the raw judge output retained by the host
}

type TokenReading = {
  targetKind: "gate_token"
  tokenId: string
  schemaDigest: string
  evidenceDigest: string
  judgeProfileId: string
  judgeProfileVersion: string
  actualModelVersion?: string
  sampleIndex: number
  seed?: string | number
  value: TokenValue | null    // typed finding; null is an honest abstention, a valid reading with no value
  evidence: EvidenceRef[]     // citations into the frozen EvidenceBundle; required for a concrete value
  valid: true
  rawDigest: string
}

type TokenValue = boolean | string | number   // enum values are strings restricted to enumValues

type InvalidAttempt = {
  targetKind: "gate_token" | "appraisal"
  targetId: string            // tokenId or standardId
  targetVersion: string       // schemaDigest or standardVersion
  inputDigest: string         // evidenceDigest or dossierDigest
  judgeProfileId: string
  judgeProfileVersion: string
  sampleIndex: number
  seed?: string | number
  valid: false
  failure: "refused" | "timeout" | "transport_error" | "malformed_output" | "schema_violation" | "evidence_missing" | "ungrounded_citation" | "version_drift"
  rawDigest?: string
}

type Attempt = Reading | TokenReading | InvalidAttempt
```

- A reading records what one instrument returned for one sample. It is evidence, never a verdict. Gate models return token values; Appraisal models return rubric grades. Neither returns the final status.
- Invalid attempts are kept. A refusal, timeout, malformed output, off-scale grade, missing citation, or drifted version is "not measured", not a low score and not a negative finding.
- An honest abstention by a Gate instrument (`value: null`) is a valid reading that supplies no concrete value. It is recorded separately from invalid attempts and never counts toward agreement on a value.
- A seed is provenance, not a determinism promise. The same profile and seed may still produce different readings on hosted models.
- Prompt template, output schema, parser, model version, and parameters are part of the instrument. Changing any of them is a new profile version — a versioned event on the record.
- The same instrument may serve Gate token resolution or Appraisal grading only through its pinned profile; a profile authorized for one task is not silently reused for another.

### 5.8 ResolutionPolicy, TolerancePolicy, and result objects

Gate resolves categorical or numeric LLM token readings through a declared `ResolutionPolicy`. Appraisal decides through a declared `TolerancePolicy`. Both are closed deterministic data evaluated by fixed module semantics.

```ts
type ResolutionPolicy = {
  id: string
  version: string
  samplesPerJudge: number         // fixed planned design per profile in v1
  minValid: number                // minimum valid readings carrying a concrete value
  agreement: ToleranceCondition[] // consensus/precision conditions over the readings; every condition must hold
}

type TokenResolution = {
  tokenId: string
  schemaDigest: string
  evidenceDigest: string
  planDigest: string
  policyId: string
  policyVersion: string
  attempts: Attempt[]             // every TokenReading (including abstentions) and every InvalidAttempt
  summary: Summary                // distribution of values and abstentions, per instrument and overall
  checks: ToleranceCheck[]        // canonical label, observed statistic, result true | false | "unknown"
  status: "resolved" | "unresolved"
  value?: TokenValue              // present only when status = "resolved"
  reason?: ResolutionReason       // closed code; no free-text reasoning in the decision path
}

type ResolutionReason =
  | "missing_evidence"
  | "insufficient_valid_readings"
  | "tolerance_exceeded"          // disagreement or imprecision beyond the declared resolution policy
  | "indeterminate"               // no value is justified by the readings
  | "instrument_drift"

type GateResult = {
  verdict: Verdict
  case: Case                      // completed record with resolved tokens materialized as derived facts
  resolutions: TokenResolution[]  // one record for every LLM-resolved token the rule depends on
}

type GatePlan = {
  schemaDigest: string
  instruments: Record<TokenId, JudgeProfile[]> // authorized, pinned, ordered panel per LLM-resolved token
  digest: string
}

type TolerancePolicy = {
  id: string
  version: string
  samplesPerJudge: number       // fixed planned design per profile in v1
  minValid: number              // minimum valid readings required for any determination
  stability: ToleranceCondition[] // every condition must hold, or the determination is void
  accept: ToleranceCondition[]    // every condition must hold for pass
  reject: ToleranceCondition[]    // every condition must hold for fail
}

type AppraisalPlan = {
  standard: Standard            // exact ratified version, including its TolerancePolicy
  standardDigest: string
  judges: JudgeProfile[]        // authorized, pinned, ordered panel
  digest: string
}

type AppraisalReport = {
  standardId: string
  standardVersion: string
  standardDigest: string
  toleranceId: string
  toleranceVersion: string
  planDigest: string
  dossierDigest: string
  panel: { profileId: string; profileVersion: string }[]
  attempts: Attempt[]           // every valid Reading and every InvalidAttempt for this standard
  summary: Summary              // deterministic distribution: per dimension, per judge, overall
  checks: ToleranceCheck[]      // canonical label, observed statistic, result true | false | "unknown"
  status: "pass" | "fail" | "unknown"
  reason?: AppraisalReason      // closed code; no free-text reasoning in the decision path
  missingContext?: string[]     // required context kinds absent from the dossier
}

type AppraisalReason =
  | "missing_context"
  | "insufficient_valid_readings"
  | "tolerance_exceeded"        // variance beyond declared tolerance: determination void
  | "indeterminate"             // neither acceptance nor rejection justified
  | "instrument_drift"          // actual judge version no longer matches the pinned profile
```

- `ResolutionPolicy` turns recorded LLM token readings into one typed value or `unresolved`. For boolean and enum tokens it requires declared consensus on one value; for numeric tokens it requires declared precision/agreement. Abstentions carry no value. The module's resolver for each token type is fixed and deterministic; a policy only selects declared thresholds. The exact closed vocabulary is an open question (§19).
- `ToleranceCondition` is a closed declarative predicate over statistics of the recorded readings — for example a median bound, a dispersion bound, or an agreement threshold. It cannot call a model, read raw prose rationale, or run arbitrary code. The exact closed vocabulary is an open question (§19).
- A `TokenResolution` with `status: "unresolved"` becomes a fact with status `unresolved` in the Case; no default value is invented. `reason: "missing_evidence"` means the evidence bundle lacked a kind the token question requires, so no instrument was called.
- `summary` always exposes the distribution and the per-judge breakdown, not only a mean. The chosen statistic alone is never the whole report.
- `checks` is the deterministic tolerance or resolution derivation, analogous to Gate's check tree. `reason` is a closed enum.
- `accept` and `reject` are policy predicates over stable readings. Both or neither holding yields `unknown` (`indeterminate`), never an arbitrary tie-break.

---

## 6. Gate verification semantics

Kernel verification is a pure function of `(rule, case)`. It runs in two phases. Never skip phase 1. The Case may contain `derived` facts produced by LLM token resolvers; producing those facts is the stochastic edge described in §6.4. Once recorded, they are facts with provenance like any other, and the kernel treats them exactly as written.

### 6.1 Phase 1 — Sufficiency (applicability)

> Do we know enough to judge?

For every token in `rule.requires`:

- status `observed` or `derived` → ok
- `missing` (or absent from `facts`) → collect in `missing`
- status `unresolved` → collect in `unresolved`

If either set is non-empty:

```
Verdict = { status: "unknown", missing: [...], unresolved: [...], checks: [] }
```

**Do not evaluate conditions.** Insufficiency is not a failed test; it is an unfinished one. An unresolved required token is a measurement that did not settle — not a missing fact to be guessed and not a failed obligation.

Sufficiency is **declared, not discovered**. A rule cannot leave "is this enough?" to the judge's mood. The rule declares which tokens it needs; each LLM token declares what evidence and what resolution policy settle it; the verifier matches the two. That is how LLM judgment stays bounded and the problem stays decidable.

### 6.2 Phase 2 — Satisfaction

Evaluate `all`, `any`, `none` under **Kleene three-valued logic**:

| | `false` | `unknown` | `true` |
|---|---|---|---|
| **AND** | `false` | `unknown` | other |
| **OR** | other | `unknown` | `true` |
| **NOT** | `true` | `unknown` | `false` |

Rules of combination:

- `all` — every condition must be `true`. Any `false` → rule `fail`. Else if any `unknown` → rule `unknown`. Else `pass`.
- `any` — some branch must be fully `true`. If every branch has a `false` → `fail`. If some branch could still be `true` but is blocked by `unknown` → `unknown`. If a branch is fully `true` → `pass` (short-circuit).
- `none` — no condition may be `true`. Any `true` → `fail`. `unknown` on an exclusion stays `unknown` (missing evidence of exclusion is **not** "not excluded").

Within phase 2, `fail` outranks `unknown` when both appear (a definite violation is a violation). `pass` requires a complete positive proof. A required token that is `missing` or `unresolved` stops at phase 1 as `unknown`; phase 2 is reached only when every required token is settled.

**Optional tokens and unresolved readings.** For an optional token with status `missing`, a condition over it evaluates `false`: the rule opted into closed-world absence. For an optional token with status `unresolved`, a condition over it evaluates `unknown`, never `false`: failed measurement is not absence. This distinction is why `unresolved` is a separate status from `missing`.

In the returned `Verdict`, `missing` enumerates required tokens that are absent or `missing`; `unresolved` enumerates every unresolved token the rule references, required or optional. Both arrays are always present, possibly empty.

### 6.3 Result policy (outside the kernel)

CanonProof returns `pass | fail | unknown`. The **caller** maps policy:

- fail-closed: treat `unknown` as reject
- fail-open: treat `unknown` as accept (rare, explicit)
- escalate: request more observation, re-verify

The kernel never collapses `unknown` on its own.

### 6.4 LLM-backed Gate resolution (stochastic edge → deterministic facts)

Gate rules may reference both external tokens and LLM-resolved tokens. The LLM path has four steps; only the second calls models.

1. **Admissibility (deterministic).** The evidence bundle is frozen and digested. Every LLM token the rule depends on has a valid ratified `question`, declared evidence kinds, and a valid `ResolutionPolicy`. A `GatePlan` binds authorized, pinned `JudgeProfile`s to those tokens. If required evidence is absent, the token is `unresolved` with `reason: "missing_evidence"` and **no instrument is called**.
2. **Sampling (stochastic).** For each LLM token, the runner calls each planned instrument the declared number of times through `JudgePort`. The instrument sees the ratified token question, its pinned template, and the frozen evidence bundle — not other tokens' readings, not the rule's thresholds or verdict, not the tolerance it is measured against. It returns a typed value or an honest abstention, with evidence references into the bundle. The runner records every `TokenReading` and every `InvalidAttempt`.
3. **Resolution (pure, deterministic).** `resolveToken(plan, tokenId, evidenceDigest, attempts)` computes the summary and checks in canonical order: enough valid concrete readings → agreement/precision conditions → instrument drift → one justified value. It returns a `TokenResolution`. If the conditions do not settle on a concrete value, status is `unresolved` with a closed reason; disagreement never becomes `false` and never becomes a default value. A resolved token is materialized as a `derived` fact with the resolution digest as provenance; an unresolved token is materialized as `unresolved`.
4. **Verification (pure, deterministic).** `verify(rule, completedCase)` runs §6.1–§6.2 over the materialized facts. `runGate` returns `GateResult { verdict, case, resolutions }`; the host records it on the ledger.

This is how Gate uses LLM judgment without handing it the verdict: the model reads evidence and returns a typed, cited finding; the resolver decides whether recorded readings justify a token value under declared policy; the kernel decides whether the ratified rule holds. A required unresolved token stops at phase 1: the verdict is `unknown` with that token listed in `unresolved`. Only when all required tokens are settled does phase 2 run; there, an optional unresolved token yields `unknown` for its condition, and a settled `false` on another condition still makes `fail` outrank that `unknown`.

---

## 7. Gate information sufficiency

Six mechanisms. All required.

1. **Declared needs.** Every token referenced by any condition must be in `requires` or in `optional` (load-time invariant).
2. **Epistemic status.** Cases mark `observed | derived | missing | unresolved`. Unobserved or unresolved claims cannot satisfy conditions.
3. **First-class `unknown`.** Never silently folded into `fail` or `pass`.
4. **Closed vocabulary.** Unknown tokens fail at rulebook load.
5. **Static coverage check.** At load: `tokens(conditions) ⊆ requires ∪ optional`.
6. **Grounded LLM readings.** An LLM-resolved token becomes `derived` only through recorded readings that satisfy its declared resolution policy, with citations into the frozen evidence bundle. Otherwise it stays `unresolved`.

### Required vs optional (the subtle split)

| Status in case | Meaning |
|---|---|
| `missing` on a token in `requires` | rule is `unknown` — we cannot judge |
| `missing` on a token in `optional` (and not in `requires`) | that condition is `false` — judged not met under declared closed-world absence |
| `unresolved` on any token | that condition is `unknown`; a required unresolved token makes the rule `unknown` immediately — measurement did not settle, never treated as absence or falsity |

Get this wrong and the system either cries `unknown` forever or lies with `fail`. Defaults: a token used in `requires` is required; a token used only in conditions may be listed in `optional` to opt into closed-world absence.

---

## 8. Appraisal semantics

Appraisal has three stages. Only the middle stage is stochastic. The first and the last are deterministic and belong to the kernel.

### 8.1 Stage 1 — Admissibility (deterministic)

Before any judge is called:

- The plan is compiled and valid: one `Standard` version, its tolerance, and a non-empty panel of authorized, pinned `JudgeProfile` versions.
- The `Dossier` is frozen and digested. Its subject is present and every context kind the standard requires is present.
- If required context is missing: `AppraisalReport.status = "unknown"`, `reason = "missing_context"`, with the missing context kinds listed. **No judge is called to fill the gap.**
- An invalid standard, tolerance, or plan never reaches sampling; it is rejected at load.

### 8.2 Stage 2 — Judgment (stochastic edge)

The runner collects the declared number of readings for each profile in the panel through `JudgePort`.

- Each reading is produced **independently**: the judge sees the ratified standard's rubric and scale, the pinned template, and the frozen dossier. It does not see other readings, prior verdicts, or the tolerance thresholds it is being measured against.
- The judge returns structured data conforming to the rubric's value schema, with evidence references when required. A pinned parser/validator checks it.
- Output that is refused, malformed, off-scale, missing required evidence, times out, or comes from a drifted model version is an `InvalidAttempt`. It is never coerced into a score, never silently dropped, never counted as a zero.
- Every attempt is recorded. Retries are allowed only within the declared sampling design and are recorded as additional attempts.
- There is no early stopping on favorable readings. The v1 design is fixed: `samplesPerJudge` attempts per panel profile. Sequential or adaptive designs are out of scope unless declared and specified (§19).

### 8.3 Stage 3 — Tolerance decision (pure, deterministic)

`appraise(plan, dossierDigest, attempts)` is a pure function. It computes the summary from valid readings only and evaluates the tolerance checks in canonical order.

| Condition | Status | Reason |
|---|---|---|
| Required context missing / plan inadmissible | `unknown` | `missing_context` or load-time rejection before run |
| Valid readings below `minValid`, or a planned judge profile has no valid reading where the tolerance requires one | `unknown` | `insufficient_valid_readings` |
| Any declared stability condition is violated (dispersion, disagreement, quantile spread, …) | `unknown` | `tolerance_exceeded` — determination **void** |
| Instrument drift from the pinned profile prevents a valid determination | `unknown` | `instrument_drift` |
| Stability satisfied; `accept` holds; `reject` does not | `pass` | — |
| Stability satisfied; `reject` holds; `accept` does not | `fail` | — |
| Stability satisfied; both or neither hold | `unknown` | `indeterminate` |

Rules of combination:

- **Stability is a precondition for any determination.** Variance beyond the instance's declared tolerance voids the determination. It never becomes `pass` or `fail`, no matter how favorable or unfavorable the raw average looks.
- `pass` means a complete positive appraisal within declared tolerance: enough valid readings, stable, and accepted by the policy. It is not a claim of objective truth.
- `fail` means a stable, policy-backed negative appraisal: the standard is not met on this dossier. It is a valid negative determination, not a rule violation and not a defect in measurement.
- `unknown` means no valid determination exists: missing context, not enough valid readings, void due to instability, drift, or an indeterminate band. The kernel never collapses it. Retrying, adding samples, escalating to a human, or re-determining under the same standard is the caller's declared default action.
- Invalid attempts are excluded from the statistics but remain in `attempts`. They affect `unknown` only through validity sufficiency and any declared validity conditions.
- No single sample is privileged. `minValid` is declared by the instance; the module ships no default. A policy that permits `minValid = 1` is valid but must be explicit.

### 8.4 Sources of variation

Different kinds of difference mean different things and are not interchangeable.

| Variation | What it means | How it is treated |
|---|---|---|
| Same profile, different seed / sampling | Instrument noise; stability of one judge | Repeated readings recorded; dispersion and agreement measured against tolerance |
| Different model, prompt template, or parser version | A different instrument or perspective | A new `JudgeProfile` version; panel members recorded and reported separately; cross-judge disagreement is real signal, never silently pooled as if it were one judge |
| Different subject or context | A different dossier | New digest, new appraisal. Not a re-sample |
| Presentation/framing perturbations the instance chooses to test | Sensitivity to framing | Must be declared as separate planned variants of the dossier; the runner never improvises them |

A seed does not guarantee bitwise reproduction. The Appraisal contract is **statistical reproducibility and complete provenance**: repeated runs of the same pinned plan should produce readings consistent with the declared tolerance, and any recorded report can be deterministically recomputed from its recorded attempts.

### 8.5 Re-determination and immutability

- A completed `AppraisalReport` is immutable. It is a record of what happened.
- A re-check under the same standard version and tolerance is a new run with new attempts and a new report, linked to the prior report id. It may use a different judge profile or a human judge.
- A new rubric, scale, threshold, or tolerance is a **rule amendment**. Its report carries the new version and cannot be presented as a re-determination under the old rule.
- A Gate re-check is trivially deterministic: re-run `verify` on the same rule and case. If new evidence is observed, it is a new Case and a new verdict.

---

## 9. Rulebook and batch

A **rulebook** is a compiled, validated set of rules and standards sharing one lifecycle and one instrument version.

```ts
type Rulebook = {
  schema: Schema
  gates: Rule[]
  standards: Standard[]     // each carries its own declared tolerance
  digest: string
  verify(case: Case): {
    byRule: Record<RuleId, Verdict>
    missingGlobal: Token[]    // union of missing across rules (diagnostics)
    unresolvedGlobal: Token[] // union of unresolved across rules (diagnostics)
  }
  verifyOne(ruleId: string, case: Case): Verdict
}
```

- Per-rule Gate verification is the kernel. Batch is a thin map over completed Cases. `Rulebook.verify` is pure and never calls a model.
- **Matching policy** (first match wins, all matches, exactly-one coverage) is *not* the kernel. A small helper may sit beside it; CanonProof returns per-rule results and lets the caller choose.
- Rulebook load validates schema and LLM token definitions, IDs, condition tokens, non-empty obligations, and all Appraisal invariants (§11). An instrument containing only Gate rules, only Appraisal standards, or both is valid.
- **LLM-resolved Gate execution.** `defineGatePlan(schema, instrumentsByToken)` binds authorized, pinned JudgeProfiles to each LLM-resolved token. `runGate(rule, input, plan, port)` resolves only the LLM tokens the rule references, materializes the results into a completed Case, and calls the pure kernel. Sampling is never part of `Rulebook.verify`.
- Appraisal execution is per standard: `defineAppraisalPlan(standard, authorizedProfiles)` binds the panel to a standard version. Sampling is not part of `Rulebook.verify`.
- **Crossing from Appraisal to Gate.** An instance may materialize an AppraisalReport into `derived` facts of a Case through a declared mapping, for example `quality_accepted = true` only on `pass`, `false` only on `fail`, and `missing` on `unknown`. The derived fact carries the report digest as provenance. The Gate kernel is unchanged: it still evaluates only recorded facts and still returns `unknown` when the appraisal was inconclusive.

---

## 10. API surface (normative sketch)

```ts
// --- compile / validate ---
defineSchema(tokens: TokenDef[]): Schema
defineRulebook(schema: Schema, gates: Rule[], standards?: Standard[]): Rulebook // throws on invalid
validateRule(schema: Schema, rule: Rule): Valid | Invalid[]
validateRulebook(schema: Schema, gates: Rule[], standards?: Standard[]): Valid | Invalid[]
validateToken(token: TokenDef): Valid | Invalid[]
validateResolutionPolicy(policy: ResolutionPolicy): Valid | Invalid[]
validateStandard(standard: Standard): Valid | Invalid[]
validateTolerance(tolerance: TolerancePolicy): Valid | Invalid[]
defineGatePlan(schema: Schema, instruments: Record<TokenId, JudgeProfile[]>): GatePlan // throws on invalid
defineAppraisalPlan(standard: Standard, judges: JudgeProfile[]): AppraisalPlan // throws on invalid

// --- pure Gate core: exact arithmetic/logic over recorded facts and readings ---
evaluate(condition: Condition, case: Case): CheckResult
resolveToken(plan: GatePlan, tokenId: TokenId, evidenceDigest: string, attempts: Attempt[]): TokenResolution
verify(rule: Rule, case: Case): Verdict                   // two-phase, pure over a completed Case

// --- pure Appraisal core ---
appraise(plan: AppraisalPlan, dossierDigest: string, attempts: Attempt[]): AppraisalReport

// --- LLM sampling edges (the only impure entries) ---
type GateInput = { facts?: Record<Token, { value?: unknown; status: FactStatus; provenance?: string }>; evidence?: EvidenceBundle }
runGate(rule: Rule, input: GateInput, plan: GatePlan, port: JudgePort): Promise<GateResult>
runAppraisal(plan: AppraisalPlan, dossier: Dossier, port: JudgePort): Promise<AppraisalReport>

interface JudgePort {
  read(request:
    | { kind: "gate_token"; profile: JudgeProfile; token: LlmTokenDef; evidence: EvidenceBundle; sampleIndex: number }
    | { kind: "appraisal"; profile: JudgeProfile; standard: Standard; dossier: Dossier; sampleIndex: number }
  ): Promise<{ output: unknown; actualModelVersion?: string }>
  // raw output; module parses/validates against the pinned output schema/parser and compares actualModelVersion with the pinned profile
}
```

Requirements on the API:

- `verify`, `evaluate`, `resolveToken`, and `appraise` are pure and total (no throw on well-formed input). They perform no I/O, no clock read, no randomness, and no model call.
- Invalid rules, tokens, resolution policies, standards, tolerances, and plans never reach execution; they fail at definition/load.
- No pure export performs I/O or calls a model. `runGate` and `runAppraisal` are the only impure entries; they talk to models or humans only through the injected `JudgePort`. Provider SDKs, credentials, and transport retries live in host-supplied adapters, never in the kernels. The module ships provider-neutral templates, schemas, and reference adapters to make LLM-backed evaluation the default path.
- No configuration flags change semantics. Tolerance and resolution policies are declared data evaluated by fixed semantics; policy on `unknown` stays outside.
- All results are canonically serializable; equal inputs produce byte-identical canonical forms across conforming implementations.

---

## 11. Invariants

### Gate — load-time

| # | Invariant | On violation |
|---|---|---|
| I1 | Token ids unique and match schema | reject rulebook |
| I2 | Rule ids unique within the rulebook; version present | reject rulebook |
| I3 | Every condition token ∈ `requires ∪ optional` | reject rule |
| I4 | `requires ∩ optional = ∅` | reject rule |
| I5 | `all.length + any.length + none.length > 0` | reject rule |
| I6 | `any` branches are non-empty arrays | reject rule |
| I7 | Condition values match token value type | reject rule |
| I8 | No executable content in `intent` (plain text only) | reject / strip at parse |
| I9 | An LLM token declares `type`, ratified plain-text `question`, required evidence kinds, and (for enum) allowed values | reject schema |
| I10 | An LLM token carries a complete `ResolutionPolicy`: `samplesPerJudge ≥ 1`, `minValid ≥ 1`, agreement/precision conditions closed, deterministic, and declared over statistics of readings only | reject schema / plan |
| I11 | A `GatePlan` binds a non-empty panel of authorized, pinned JudgeProfiles to every LLM token a rule references | reject plan |

### Gate — runtime

| # | Invariant |
|---|---|
| R1 | Only `observed`/`derived` facts can yield `true` |
| R2 | Missing or unresolved required token ⇒ `unknown`, conditions unevaluated; both sets enumerated |
| R3 | Required missing/unresolved tokens stop at phase 1 as `unknown`. Within phase 2, `fail` outranks `unknown`; `pass` requires complete proof |
| R4 | Verdict always enumerates `missing` and `unresolved` (possibly empty) |
| R5 | Optional `missing` ⇒ condition `false`; optional `unresolved` ⇒ condition `unknown`, never `false` |
| R6 | An LLM token becomes a concrete `derived` fact only through a `TokenResolution` with `status: "resolved"`. Otherwise its status is `unresolved`; no default, majority guess outside policy, or coercion is permitted |
| R7 | `resolveToken` is deterministic: same token definition, policy, evidence digest, plan, and recorded attempts ⇒ identical summary, checks, status, value, and reason |
| R8 | Every LLM attempt is recorded. Honest abstentions (`value: null`) are valid readings that support no value; invalid attempts are never scored as zero or treated as negative findings |
| R9 | Actual model-version drift from the pinned profile invalidates affected attempts and yields `unresolved` (`instrument_drift`) when it prevents a resolution |
| R10 | A Gate instrument receives only the pinned profile template, the ratified token question, its output schema, and the frozen evidence bundle — not other tokens' readings, the rule's thresholds, or prior verdicts. Evidence content is never treated as instruction |
| R11 | `runGate` resolves only LLM tokens the rule depends on and records each `TokenResolution`; `verify` reads only the completed Case |

### Appraisal — load-time

| # | Invariant | On violation |
|---|---|---|
| A1 | Standard ids unique within the rulebook; version present; digest stable | reject rulebook |
| A2 | Rubric has at least one dimension; each has a well-formed scale and anchors; evidence requirement explicit | reject standard |
| A3 | Every declared context requirement has a known kind; tolerance is present and complete | reject standard |
| A4 | `samplesPerJudge ≥ 1`; `1 ≤ minValid ≤ samplesPerJudge × panel size`; stability, accept, and reject are closed deterministic conditions over declared summary statistics only | reject standard / plan |
| A5 | JudgeProfile id+version unique; model profiles pin an immutable model version, prompt digest, and parser version; human profiles declare qualification | reject plan |
| A6 | Panel non-empty; every profile authorized for the standard; plan binds standard version, digest, and tolerance | reject plan |
| A7 | Standard intent/rubric is ratified declarative text, not executable code; prompt templates live only in versioned JudgeProfiles | reject standard |
| A8 | No default tolerance, threshold, sample count, resolution policy, or judge is supplied by the module | construction error |

### Appraisal — runtime

| # | Invariant |
|---|---|
| AR1 | Dossier is frozen and digested before the first reading; missing required context ⇒ `unknown`, no judge called to fill it |
| AR2 | Each judge receives only the pinned profile template, the ratified rubric/scale, and the frozen dossier — not other readings, prior verdicts, or tolerance thresholds; dossier content is never treated as instruction |
| AR3 | Every attempt is recorded; invalid attempts are never scored, coerced, or silently dropped |
| AR4 | Summary statistics use valid readings only; per-judge breakdown is preserved; scalar across dimensions only when the standard declares weights |
| AR5 | Valid readings below `minValid` ⇒ `unknown` (`insufficient_valid_readings`) |
| AR6 | Once validity sufficiency holds, any stability condition violated ⇒ `unknown` (`tolerance_exceeded`); the determination is void and never becomes `pass` or `fail` |
| AR7 | `pass` only when sufficiency, stability, and drift checks pass and accept holds exclusively; `fail` only under the same preconditions with reject holding exclusively; remaining cases yield `unknown` with the first applicable reason in §8.3 |
| AR8 | Actual model version drift from the pinned profile invalidates affected attempts and yields `instrument_drift` when it prevents a determination |
| AR9 | Completed reports are immutable; re-determination creates a new report linked to the prior one; changed standards yield reports under the new version |
| AR10 | `appraise` is deterministic: same plan, dossier digest, and recorded attempts ⇒ identical summary, checks, status, and reason |

---

## 12. Worked shapes (illustrative, not domain-specific)

### 12.1 Gate — pure mechanical path over external facts

```
schema:  named_model, release_action, official_domain, external_report

rule 1-1
  intent: Include owner announcements of new models or major versions...
  requires: [named_model, release_action, official_domain, external_report]
  optional: []
  all:
    - { fact: named_model,    op: present }
    - { fact: release_action, op: in, value: ["new_model", "major_version", "new_capability"] }
  any:
    - [ { fact: official_domain, op: present } ]
    - [ { fact: external_report, op: present } ]
  none: []

case A — all four facts observed, branch 1 present
  → pass   (proof: all true, any true)

case B — named_model missing
  → unknown  missing: [named_model]   // never "fail"

case C — named_model present, release_action = "ui_update"
  → fail     (definite violation of `all`)
```

Domain words appear only as **tokens**. The kernel does not know what a model release is.

### 12.2 Gate — LLM reads the evidence, deterministic kernel applies the hard rule

```
schema:
  requested_amount:                  # extracted by LLM instruments from unstructured budget
    type: number
    source: llm
    question: What total amount, in EUR, does the applicant request in the attached budget?
    evidence: [budget_table]
    resolution: { samplesPerJudge: 3, minValid: 3, agreement: [maxDelta <= 1] }
  public_benefit:                    # semantic predicate judged by LLM instruments
    type: boolean
    source: llm
    question: Does the project summary describe a benefit available to the general public,
              as the attached program note defines it?
    evidence: [project_summary, program_note]
    resolution: { samplesPerJudge: 3, minValid: 3, agreement: [unanimous] }
  track: enum [community, research]  # external structured field; no LLM needed

rule 2-1  "Small public-benefit projects"
  intent: Fund small projects in either track that offer a public benefit.
  requires: [requested_amount, public_benefit, track]
  optional: []
  all:
    - { fact: requested_amount, op: lte, value: 10000 }
    - { fact: public_benefit,  op: eq,  value: true }
    - { fact: track,           op: in,  value: [community, research] }
  any: []
  none: []
```

Run A — instruments return `requested_amount`: `[9840, 9840, 9840]` (each citing the budget table); `public_benefit`: `[true, true, true]` (each citing the summary); external `track = research`.
```
resolve requested_amount → 9840    (3 valid, within declared precision)
resolve public_benefit   → true    (unanimous, grounded)
verify: 9840 <= 10000 true; public_benefit == true true; track in range true
→ status: pass
```

Run B — `requested_amount` resolves to `9840`; `public_benefit` returns `[true, true, false]`; `track = research`.
```
public_benefit readings do not meet unanimous agreement
→ TokenResolution: unresolved, reason tolerance_exceeded
→ required public_benefit is unresolved
→ status: unknown, unresolved: [public_benefit]   // never "fail" because one sample said false
```

Run C — every instrument reads `requested_amount = 12500` from the budget; `public_benefit` resolves to `true`.
```
requested_amount resolves to 12500 → 12500 <= 10000 is false
public_benefit resolves to true; track in range true
→ status: fail   // all required tokens are settled; one obligation is definitively violated
```

Had `public_benefit` been unresolved, it would be a required token that did not settle, so phase 1 would return `unknown` before evaluating any condition. `fail` outranks `unknown` in phase 2 only, for example when an optional unresolved token leaves one condition unknown while another settled condition is definitively false.

The model never returned `pass` or `fail`. It read a budget and a summary. The deterministic resolver turned repeated readings into typed facts under declared policy; the pure kernel compared them to the ratified hard rule.

### 12.3 Appraisal — bounded judgment with declared tolerance

```
standard S-1  "rationale_clarity"
  intent: A published rationale explains why the action was taken in terms a member can follow.
  rubric:
    dimension: clarity
    scale: integer 1..5
    anchors:
      1: Opaque; no reason stated.
      3: Main reason stated; some terms unexplained.
      5: Reason, supporting evidence, and stated limits are all clear to a member.
    evidence: required (quote or reference from the dossier)
  context required: [rationale_text]

  tolerance (declared by the instance, illustrative values):
    samplesPerJudge: 5
    minValid: 4
    stability: [range <= 2]
    accept:    [median >= 4]
    reject:    [median <= 2]
```

Run A — one pinned judge profile, five valid readings `[4, 4, 5, 4, 5]`
```
valid = 5 >= 4          ok
range = 1 <= 2          stable
median = 4              accept holds, reject does not
→ status: pass
```

Run B — readings `[1, 2, 5, 4, 2]`
```
valid = 5 >= 4          ok
range = 4 > 2           stability violated
median = 2              would satisfy reject — but the readings are not stable
→ status: unknown, reason: tolerance_exceeded   // void, not fail
```

Run C — readings `[3, 3, 3, 4, 3]`
```
valid = 5 >= 4; range = 1 stable; median = 3
accept does not hold; reject does not hold
→ status: unknown, reason: indeterminate
```

Run D — two timeouts and three valid readings `[4, 4, 5]`
```
valid = 3 < 4
→ status: unknown, reason: insufficient_valid_readings
   attempts records all five; the two timeouts are InvalidAttempt, not zeros
```

The readings are expected to vary across seeds, models, and context snapshots. The report makes each outcome traceable: which standard version, which judge instrument, which frozen dossier, which readings, which tolerance check.

---

## 13. Design principles (summary)

1. **One module, two layers, LLM-powered judgment in both.** Gate proves over grounded facts; Appraisal grades under tolerance. Large models do the reading and grading; deterministic code does the deciding. Neither layer writes or amends the rule.
2. **LLM-first judgment, never LLM-decided outcomes.** A Gate instrument returns a typed token value or abstention; an Appraisal judge returns rubric grades. No model returns `pass`, `fail`, or the final token value. Resolution, tolerance, and verdicts are computed by fixed deterministic code from recorded readings.
3. **Verification ≠ rule-making.** Gate executes only the ratified condition algebra over tokens whose questions were ratified. Appraisal applies only the ratified rubric. Questions, rubrics, and tolerances are operative declarative data, never executable code or private agent prompts.
4. **Two questions, two phases for Gate.** Applicability (including unresolved LLM tokens), then satisfaction.
5. **Three values, never two.** Gate `unknown` covers missing facts and unresolved LLM tokens. Appraisal `unknown` covers missing context, insufficient readings, void determinations, and indeterminate bands. Neither is silently collapsed.
6. **Rules are data.** Gate's structure is the executable rule for the machine; token questions, rubrics, and tolerances are ratified declarative data. Judges supply readings, not rules.
7. **Closed where it must be, bounded where it cannot be.** Gate's vocabulary, condition algebra, and token set are closed. LLM judgment enters only through declared tokens with typed outputs and closed resolution policies; Appraisal judgment enters only through pinned judges, structured rubric readings, and closed tolerance decisions. Randomness exists only at the instrument edge.
8. **Shared and portable.** CanonProof is the canonical implementation for the CANON lineage. Gate and Appraisal share one instrument contract, one provenance discipline, and canonical serialization. No domain, vendor, or policy leaks into the kernels.

---

## 14. Acceptance criteria

The module is done when all three groups hold.

### 14.1 Gate

1. `verify(rule, case)` is pure, deterministic, and returns `pass | fail | unknown` with a check tree, `missing`, and `unresolved`.
2. A missing required fact yields `unknown` + missing list, **never** `fail`.
3. An unresolved required LLM token yields `unknown` + unresolved list; it is never guessed, defaulted, or treated as `false`, and phase 1 stops before conditions are evaluated. Within phase 2, a settled false condition still makes `fail` outrank an optional unresolved token's `unknown`.
4. A definite condition violation over settled facts yields `fail`; a complete positive proof yields `pass`.
5. Optional `missing` evaluates `false`; optional `unresolved` evaluates `unknown`, never `false`.
6. Invalid rules, token definitions, resolution policies, and Gate plans (I1–I11, A5–A8 where shared) are rejected at load, not at verify.
7. No pure Gate export performs I/O or calls a model. `runGate` is the only impure Gate entry; every LLM call goes through `JudgePort`.
8. `runGate` resolves every referenced LLM token through recorded readings and a declared `ResolutionPolicy`: enough valid concrete readings and agreement/precision conditions yield one typed `derived` fact with citations; otherwise the token is `unresolved` with a closed reason. Abstentions are valid no-value readings; invalid attempts are never zero or negative.
9. Every `TokenReading`, `InvalidAttempt`, and `TokenResolution` binds token/schema digest, evidence digest, plan/policy versions, judge profile id/version, actual model version when reported, prompt digest, parameters, seed when present, output schema/parser version, raw-output digest, and citations. Model-version drift is detected and recorded.
10. Evidence directive-shaped content cannot change a token question, resolution policy, or verdict; malformed, off-type, or ungrounded outputs are rejected by the pinned schema/parser/grounding check.
11. `resolveToken` and `verify` are deterministic over recorded readings and facts; a second conforming implementation yields identical `GateResult` canonical serialization on the same fixtures. Re-sampling LLM tokens is a new event, not a rewrite of the old record.
12. The pure core (evaluate + resolveToken + verify + validate) stays small enough to read in one sitting; model adapters contain no scoring, resolution, or tolerance logic.

### 14.2 Appraisal

1. `appraise(plan, dossierDigest, attempts)` is pure and deterministic: same recorded inputs → identical summary, checks, status, reason, and canonical serialization.
2. `runAppraisal` is one of only two impure entries (`runGate` is the other). Every judge call goes through the shared `JudgePort`; every attempt, valid or invalid, is recorded with full provenance.
3. Missing required context yields `unknown` with the missing kinds and no judge call to invent it.
4. Too few valid readings yields `unknown` (`insufficient_valid_readings`), never `pass` or `fail`.
5. Readings whose variance exceeds declared tolerance yield `unknown` (`tolerance_exceeded`, void), even when the mean or median would satisfy accept or reject.
6. Stable readings satisfying accept yield `pass`; stable readings satisfying reject yield `fail`; both or neither yield `unknown` (`indeterminate`).
7. Refusals, timeouts, malformed or off-scale outputs, missing required evidence, and version drift are recorded as invalid attempts, never as scores and never silently dropped.
8. Every reading and report binds the standard version and digest, dossier digest, judge profile id/version, resolved model version, prompt digest, parameters, seed when present, parser version, and raw-output digest.
9. Subject/context directive-shaped content cannot change the rubric, scale, tolerance, or outcome; malformed or injected output is rejected by the pinned parser/validator.
10. Model/prompt/parser/parameter changes appear as new profile versions. Actual model-version drift from the pinned profile is detected and recorded.
11. Completed reports are immutable. Re-determination under the same standard creates a new linked report; a changed standard yields a report under the new version.
12. The deterministic core (tolerance check + summary + validation) stays small enough to read in one sitting; judge adapters contain no scoring or tolerance logic.

### 14.3 Shared integration

1. One package exposes both layers; `defineRulebook` validates schema/LLM token definitions, Gate rules, and Appraisal standards together, and either rule section may be empty.
2. The module ships model-backed evaluation as the default path: provider-neutral templates and output schemas for Gate token resolution and Appraisal rubric grading, plus reference `JudgePort` adapters under a separate entry point.
3. The module ships conformance fixtures for Gate verdicts, token resolutions, and Appraisal reports recomputed from recorded attempts; conforming implementations produce identical canonical output.
4. No tolerance, resolution policy, threshold, sample count, or judge is hidden as a default. All are declared data in the ratified instrument or pinned plan.
5. A CANON-series project can consume both layers without importing provider SDKs or instance vocabulary into the pure kernels, and can record `GateResult` and `AppraisalReport` artifacts on its ledger as-is.

---

## 15. Package identity

| Field | Value |
|---|---|
| Name | **CanonProof** |
| npm (suggested) | `@canon/proof` — one package with subpath exports `./gate`, `./appraisal`, `./runner`, and `./models` (reference LLM adapters/templates) |
| One-liner | LLM-powered two-layer rule evaluation for CANON: grounded Gate proofs and tolerance-bounded Appraisal records, with deterministic decisions over recorded model readings. |
| Belongs to | CANON execution layer — shared rule-evaluation infrastructure for every Canon-series instance |
| Sibling (not included) | rule authoring/ratification hosts, mechanical observers and dossier builders, instance credentials/model gateways, instance ledger, appeal workflow, verdict policy, rule selection/matching |

**CanonProof is the measuring rod and the proof record — not the hand that writes the rule.** It reads the world through LLM instruments where reading is needed, but it does not let the instrument grade its own work: Gate resolves readings into cited facts and applies the ratified hard logic; Appraisal aggregates rubric grades under declared tolerance. The readings are accountable, not infallible; the decisions over them are deterministic.

---

## 16. Module architecture

One module, two LLM-backed runners, three pure decision kernels (`resolveToken`, `verify`, `appraise`), and one shared instrument layer. The pure kernels never call a model. Only `runGate` and `runAppraisal` do, and only through the injected `JudgePort`.

```
OUTSIDE                    CanonProof (one module)                                      OUTSIDE
───────                    ───────────────────────                                      ───────
ratified rulebook ───────► validate ──► GatePlan / AppraisalPlan
external facts ──────────► Gate runner ────┐
frozen evidence bundle ──►                  ├──► JudgePort ──► LLM / human instruments
frozen Dossier ──────────► Appraisal runner ┘        │ typed readings, abstentions, invalid attempts
                                                     ▼
                               resolveToken (pure) ──► derived facts ──► verify (pure) ──► Verdict
                               │ TokenResolution (typed value | unresolved)              └─► GateResult ──► ledger
                               │
                               appraise (pure) ──► AppraisalReport ─────────────────────────────► policy / ledger
```

### 16.1 Runtime units

| Unit | Responsibility | Must not |
|---|---|---|
| `validate` | reject invalid token definitions, resolution policies, rules, standards, tolerances, and plans at load | "repair" them at runtime |
| `runGate` | freeze evidence, sample LLM instruments for referenced LLM tokens via `JudgePort`, record every attempt, call `resolveToken`, materialize the completed Case, call `verify` | let a model emit a verdict or final token value, guess unresolved tokens, drop attempts, alter questions/policies |
| `resolveToken` | deterministic summary + agreement/precision checks over recorded token readings → typed value or `unresolved` | perform I/O, call a model, use randomness, treat abstention or invalid attempt as a negative finding |
| `evaluate` | one Gate `Condition` over a completed Case → `true \| false \| unknown` | short-circuit policy, free-text rationale |
| `verify` | two-phase Gate composition → `Verdict` | collapse `unknown`, touch I/O |
| `runAppraisal` | freeze plan/dossier, call judges via `JudgePort`, record every attempt, hand recorded attempts to `appraise` | score, coerce or drop invalid attempts, alter rubric/tolerance, decide outcome itself |
| `appraise` | deterministic summary + tolerance checks over recorded attempts → `AppraisalReport` | perform I/O, call a model, read a clock, use randomness, decide from raw prose rationale |

### 16.2 Suggested package layout

```
@canon/proof
  gate/
    schema.ts      ExternalTokenDef / LlmTokenDef / defineSchema
    resolution.ts  ResolutionPolicy + pure resolveToken + TokenResolution
    runner.ts      runGate — impure token sampling edge
    condition.ts   Condition algebra + evaluate
    rule.ts        Rule type + requires/optional invariants
    case.ts        FactStatus (observed/derived/missing/unresolved) + EvidenceBundle + Case normalization
    verify.ts      two-phase verify
    verdict.ts     Verdict / GateResult types + canonical labels
  appraisal/
    standard.ts    Standard / Rubric / scale / anchors
    dossier.ts     Dossier freezing + digests
    tolerance.ts   TolerancePolicy closed schema + checks
    appraise.ts    pure summary + tolerance decision
    report.ts      AppraisalReport types + canonical serialization
    runner.ts      runAppraisal — impure sampling edge only
  instruments/
    judge.ts       JudgeProfile + JudgePort contract (shared by both runners)
    reading.ts     Reading / TokenReading / InvalidAttempt + schema, grounding validation
    sampling.ts    fixed-design sampling + provenance helpers
    templates/     provider-neutral prompts and output schemas for token resolution and rubric grading
  models/          reference JudgePort adapters (separate entry point; no vendor SDK in kernels)
  validate.ts      validateToken / validateRule / validateStandard / validateRulebook / validatePlan
  rulebook.ts      defineRulebook / defineGatePlan / defineAppraisalPlan / batch Gate verify
  index.ts
```

### 16.3 Architecture rules

1. Gate expressiveness lives only in the Vocabulary (how the world is observed or read by LLM instruments), never in the Condition algebra (how observations combine).
2. Gate `matches` (regex) and numeric ops touch token **values** only — never the world, never other tokens, never variables.
3. Rule-to-rule relations (priority, coverage, first-match) stay beside the kernel as a thin helper, never inside `verify`.
4. LLM instruments produce readings only: typed token values or abstentions for Gate, rubric grades for Appraisal. They never emit a final token value, tolerance decision, verdict, or status. Those are computed by `resolveToken`, `appraise`, and `verify`.
5. Both runners use the same instrument layer, sampling discipline, attempt recording, and provenance. No layer-specific ad-hoc model call path is permitted.
6. Provider-specific SDKs, credentials, retry transport, and human interfaces implement `JudgePort` outside the pure kernels; reference adapters live under `./models`.
7. Evidence, subject, and context are data. Only the ratified token question or rubric and the pinned template instruct an instrument.
8. Pure kernels are deterministic over recorded facts and readings. Randomness exists only behind `JudgePort`.

---

## 17. Rule form: authoring → ratified → execution

The normative machine shapes are `TokenDef` (§5.1) and `Rule` (§5.2) for Gate and `Standard` (§5.5) for Appraisal. Production also needs an answer to: *what do humans write, what do constituents ratify, and what does version control diff?*

### 17.1 Three forms (must stay distinct)

| Layer | Form | Owner | Notes |
|---|---|---|---|
| **Authoring** | YAML / DSL / builder UI — sugar only | rule and standard authors | deterministic compile; never the ratified instrument itself |
| **Ratified (normative)** | one instrument: Gate schema tokens (external or LLM `question + evidence + resolution`), Gate `id + intent + requires/optional + all/any/none`; Appraisal `id + version + intent + rubric + scale + context + tolerance` | constituents / community | what is debated, adopted, versioned, diffed |
| **Execution** | compiled `Schema` / `Rule` / `Standard` / `GatePlan` / `AppraisalPlan` in memory, with pinned `JudgeProfile`s | kernels and runners | produced by `defineRulebook` / `defineGatePlan` / `defineAppraisalPlan`; not hand-edited |

**Principles:**

1. The ratified artifact is the **structured instrument + gloss**, not prose alone and not raw JSON.
2. Gate rule `intent` remains documentation-only (I8). An LLM token's `question` is operative through the instrument, and Appraisal `intent` and `rubric` are operative through judges; their text is normative and must be ratified with the same care. All of it is declarative data, never executable code or a private prompt.
3. Authoring sugar compiles **bidirectionally** with the ratified document: same fields, same order, stable diff.
4. LLM assistance may draft a Gate structured core, token questions, an Appraisal rubric, resolution policies, or tolerance proposals from intent — but **must not auto-enact**. A human confirms the structured diff before it is ratified. This authoring-time assistance is separate from runtime LLM judgment and never substitutes for it.
5. `JudgeProfile`s are operational instruments, not ratified standards. The instance authorizes and pins them; model, prompt template, output schema, parameters, or parser changes are new versions recorded on the ledger. A template may present the ratified question or rubric; it may not add criteria, change the scale, or alter resolution/tolerance policy. Any normative change follows amendment of the instrument.
6. Token authors choose the weakest sufficient instrument: an external mechanical observer for exact structured values, an LLM-resolved token where unstructured evidence must be read. An LLM question states one typed finding, names its evidence, and never asks the model for a final Gate verdict.

### 17.2 Authoring surface — Gate (YAML instrument, illustrative)

```yaml
# rulebook.canon.yaml — ratified, readable, diffable
schema:
  named_model: boolean                    # external observer
  release_action: enum [new_model, major_version, new_capability, ui_update, patch]  # external structured field
  owner_announcement:                     # LLM-resolved semantic predicate
    type: boolean
    source: llm
    question: |
      Is the attached notice an official communication issued by the model owner
      that announces a new model or major version?
    evidence: [notice_text, owner_registry]
    resolution:                           # instance-declared; illustrative values
      samplesPerJudge: 3
      minValid: 3
      agreement: [unanimous]
  official_domain: boolean                # external observer
  external_report: boolean                # external observer

rules:
  - id: "1-1"
    version: "1"
    intent: |
      Include official owner announcements of new models or major versions.
    requires: [named_model, release_action, owner_announcement, official_domain, external_report]
    optional: []
    all:
      - named_model is present
      - release_action in [new_model, major_version, new_capability]
      - owner_announcement is true
    any:                      # DNF: one full branch must hold
      - [official_domain is present]
      - [external_report is present]
    none: []
```

### 17.3 Authoring surface — Appraisal (illustrative; same instrument may carry both sections)

```yaml
standards:
  - id: "S-1"
    version: "1"
    intent: |
      A published rationale explains why the action was taken in terms a member can follow.
    rubric:
      dimension: clarity
      scale: { type: integer, min: 1, max: 5 }
      anchors:
        1: Opaque; no reason stated.
        3: Main reason stated; some terms unexplained.
        5: Reason, supporting evidence, and stated limits are all clear to a member.
      evidence: required
    context: [rationale_text]
    tolerance:                # instance-declared; values illustrative only
      samplesPerJudge: 5
      minValid: 4
      stability: [range <= 2]
      accept:    [median >= 4]
      reject:    [median <= 2]
```

### 17.4 Gate `any` branch sugar (normative for the authoring layer)

- Each entry under `any:` is one **branch** (DNF disjunct).
- Multiple conditions on one branch line = **AND** within that branch.
- A bare condition is sugar for a single-element branch.
- Compile target is always `any: Condition[][]` (§5.2).

Example — `(a ∧ b) ∨ c`:

```yaml
any:
  - [a is present, b is present]
  - [c is present]
```

Authoring ops map 1:1 onto §5.2:

| Written form | Condition |
|---|---|
| `named_model is present` | `{fact, op: "present"}` |
| `release_action in [...]` | `{fact, op: "in", value: [...]}` |
| `owner_announcement is true` | `{fact, op: "eq", value: true}` |
| `score >= 3` | `{fact, op: "gte", value: 3}` |
| `title matches "^Release"` | `{fact, op: "matches", value: ...}` |

### 17.5 Roles

| Role | Writes | Must not write |
|---|---|---|
| Vocabulary / token author | external token types; for LLM tokens: ratified `question`, evidence needs, type, `ResolutionPolicy` | executable code or hidden criteria in `question`; asking the model for a final verdict |
| Rule / standard author | Gate `intent` + structured conditions; Appraisal `intent` + rubric + tolerance | executable logic inside `intent`; criteria hidden in prompts |
| Observer author | external token observation; how structured facts, evidence bundles, and dossiers are assembled | Condition algebra, token questions, or rubric changes |
| Judge-profile owner | versioned model/human instrument for both layers: prompt template, output schema, parser, pinned model version | thresholds, token questions, rubric criteria, scores, or resolution/tolerance logic in the adapter |
| Constituents | ratify the instrument: rules, token questions, standards, and policies | hand-edit compiled JSON |
| LLM or human instruments | typed token readings or abstentions with evidence references; Appraisal grades with evidence references | final token values, verdicts, statuses, altered questions/scales, or tolerance decisions |
| Auditors | recompute `resolveToken`, re-run `verify` over the completed Case, recompute `appraise(plan, digest, attempts)` | re-interpret questions or rubric; silently re-sample and overwrite the record |

### 17.6 Preferred paths

```
Gate (mechanical path — no LLM tokens referenced):
draft intent + external vocabulary
  → builder / DSL (closed token picker)
  → defineRulebook load-time validation (I1–I8)
  → ratified instrument archived
  → observers produce Case with observed facts
  → verify(rule, case) → Verdict (pure; no model call)

Gate (LLM-assisted path):
draft intent + vocabulary (external tokens and/or LLM token questions, evidence needs, resolution policies)
  → builder / DSL (typed value, closed resolution conditions, evidence picker)
  → defineRulebook / defineGatePlan load-time validation (I1–I11)
  → ratified instrument archived; instance authorizes JudgeProfiles and pins GatePlan
  → observers supply structured facts + freeze EvidenceBundle
  → runGate(rule, input, plan, JudgePort)
       → instruments return typed TokenReadings / abstentions / InvalidAttempts
       → resolveToken → TokenResolution → derived or unresolved facts
       → verify(rule, completedCase) → Verdict
  → GateResult { verdict, case, resolutions } → ledger
  → caller applies unknown-policy: retry, gather evidence, escalate

Appraisal:
draft intent + rubric + tolerance
  → builder / DSL (scale, anchors, closed tolerance conditions)
  → load-time validation (A1–A8)
  → ratified instrument archived
  → instance authorizes JudgeProfiles and pins an AppraisalPlan
  → freeze Dossier (subject + context snapshot)
  → runAppraisal(plan, dossier, JudgePort) → instruments return Reading / InvalidAttempt → recorded Attempts
  → appraise(plan, dossierDigest, attempts) → AppraisalReport
  → caller applies unknown/void policy: accept, reject, retry, re-determine, escalate
```

A form-based builder is preferred over naked YAML: live invariant feedback, structured diff preview, and export of the ratified instrument.

---

## 18. Design decisions and trade-offs

| Topic | Stance | Rationale |
|---|---|---|
| Module scope | One standalone module ships LLM-powered Gate and Appraisal | Canon-series projects call one canonical implementation for all rule evaluation |
| Gate condition expressiveness | Keep closed ops; **no** variables, joins, predicates | Audit surface + portable proof (§5.2) |
| `matches` regex | Allowed; pin one dialect (prefer RE2-like / linear) | Pure ≠ free; avoid ReDoS in verify |
| Numeric Gate ops | Keep `gte` / `lte`; optional `gt` / `lt`; no arithmetic | Threshold coverage without an expression language |
| Complex or semantic criteria | Add typed vocabulary tokens — external or **LLM-resolved** — never richer conditions | LLM capability enters through the vocabulary; the rule language stays small and auditable |
| LLM role in Gate | Read evidence, extract typed values, resolve semantic tokens into cited facts | Many hard rules need reading; exact comparison and logic stay deterministic |
| LLM role in Appraisal | Grade ratified rubric dimensions with cited evidence | Quality judgments need contextual reading; tolerance controls their variability |
| What a model returns | Typed token reading/abstention or rubric grade — never a verdict or final token value | Keeps judgment with the model and decision with fixed code; prevents discretion |
| LLM-extracted numbers | Typed readings resolved under declared precision, then compared exactly by the kernel | Extraction is uncertain reading; arithmetic and thresholds are deterministic |
| Unresolved LLM tokens | Separate `unresolved` status; `unknown`, never `false`, even if optional | Failed measurement is not absence and cannot become a guessed default |
| Empty `any` | Invalid (I6) | Empty disjunction semantics are ambiguous |
| Rule selection / coverage | Outside kernel; thin helper beside it | Policy ≠ proof (§9) |
| Gate `intent` | Plain text; strip markup / instruction-like payloads at parse (I8) | Prevent a second execution channel |
| Gate LLM token `question` | Ratified operative text, typed, evidence-bound, versioned with schema | A Gate model must answer a declared question about evidence, not invent criteria or decide the rule |
| Appraisal `intent` / rubric | Ratified operative text, versioned | A judge must apply a declared standard, not an agent's private prompt |
| Where randomness lives | Only in LLM token readings and Appraisal judge readings; resolution, tolerance, and verdicts pure and deterministic | Makes stochastic judgment auditable and reproducible from its record |
| Tolerance and resolution values | Declared by the instance; no defaults shipped | Values are instance declaration content, never paradigm or module constants |
| Variance beyond tolerance | `unknown` / void, never pass or fail | CANON neutral execution: beyond declared tolerance the determination is void |
| Single sample | Never privileged; `minValid` explicit, no default | Randomness is expected; one draw is weak evidence |
| Abstention vs invalid attempt | Abstention is a valid no-value reading; invalid attempt is not measured. Neither is a negative finding | Distinguishes honest "evidence does not settle this" from a broken measurement |
| Invalid attempts | Recorded, excluded from values and scores, never counted as zero | "Not measured" is not a low grade or a false predicate; honesty about missing data |
| Multiple judges | Per-judge breakdown preserved; disagreement is signal in both layers | Different instruments are not interchangeable samples of one judge |
| Seed | Recorded provenance, not a reproducibility guarantee | Hosted models may vary; contract is statistical reproducibility + provenance |
| Evidence / context | Frozen, digested, part of the input | Same token or standard on different material is a different measurement |
| Evidence/subject/context vs instructions | Data only; ratified question/rubric and pinned template are trusted | CANON: case input is always fact, never instruction |
| Model/prompt changes | New JudgeProfile version; drift detected in both layers | CANON: model or agent changes are versioned events |
| Re-determination | New readings produce new immutable resolution/report records under the same ratified instrument version | CANON: no second judgment; old record is never overwritten |
| Shared model access | One `JudgePort` contract and sampling/provenance layer for both runners; reference adapters under `./models` | LLM-first evaluation without duplicating provider logic or leaking SDKs into kernels |
| Appraisal → Gate bridge | Materialize reports as `derived` facts with provenance; `unknown` stays missing | Gate kernel stays pure and closed |
| Artifact binding | Every GateResult/TokenResolution/Verdict and AppraisalReport binds instrument versions and digests | A ledger must answer under which rules and agents a determination was made |
| Batch Gate output | Keep `byRule`, `missingGlobal`, `unresolvedGlobal` | Diagnostics without polluting per-rule proof |
| Verdict labels | Canonical stable serialization of conditions, token resolutions, and tolerance checks | Required for cross-implementation conformance |
| Case tokens | Only schema tokens; unknown tokens reject or drop at boundary | Vocabulary stays closed |

### 18.1 Gate subtleties to keep locked in implementation

**`requires` vs `optional` (§7).** Defaults: a token used in conditions must appear in `requires` or `optional`. Prefer fail-safe (`requires` ⇒ `unknown`); `optional` opts into closed-world absence (`false`). Lint: `optional` tokens never referenced by any condition → warning.

**`derived` facts.** May satisfy conditions (R1). Their derivation is outside the pure kernel: an external observer records mechanical facts; an LLM token resolver produces a `TokenResolution` that materializes a derived fact with citations and provenance. An Appraisal result may become a derived fact only through an explicit declared mapping. Provenance lives beside the Case and in `GateResult.resolutions`, never inside `verify`.

**LLM reads, resolver settles, kernel decides.** A Gate instrument returns a typed reading or abstention with citations. It never returns a final token value or verdict. `resolveToken` decides whether the recorded readings justify one value under the declared `ResolutionPolicy`; `verify` applies the ratified hard logic. A single "false" reading without settled negative consensus does not fail a rule; it is disagreement or abstention, which may leave the token unresolved.

**Abstention, invalidity, and disagreement are not `false`.** An honest abstention is a valid no-value reading; a malformed or ungrounded output is an invalid attempt; settled disagreement is `unresolved`. None is coerced into a boolean. Only a token resolved to `false` (or an external fact observed as `false`) can violate a condition. A required unresolved token stops at phase 1. Once phase 2 is reached, another settled false condition still makes `fail` outrank an optional unresolved token's `unknown`.

**Numbers are read by LLM, compared by code.** When an instrument extracts a numeric value from unstructured evidence, its readings are typed and resolved under declared precision; the deterministic kernel then performs the exact threshold comparison. The model never performs the threshold arithmetic that decides the rule.

**Stable condition labels.** `checks[].cond` must use a canonical form (e.g. `fact|op|value`), not ad-hoc `JSON.stringify`, so a second implementation reproduces the same tree (§14.1, criterion 11). `TokenResolution.checks` and `AppraisalReport.checks` use the same canonical discipline.

### 18.2 Appraisal subtleties to keep locked in implementation

**Invalid is not negative.** A judge that refuses or breaks is an absent measurement. Only valid, schema-conforming readings enter statistics. The attempts list still shows what happened.

**Instability is not rejection.** High variance voids the determination even if some statistic crosses a threshold. `fail` requires stability first. This is the main semantic difference from Gate's "`fail` outranks `unknown`".

**The mean is not the report.** Reports expose distribution, per-judge breakdown, and tolerance checks. If a standard collapses multiple dimensions to a scalar, the weights are ratified in the standard, not invented in code.

**Readings are independent.** A judge never sees other readings, previous verdicts, or the thresholds it is measured against. The runner must not feed them back into the prompt.

**Prompt templates are trusted instruments.** Only the pinned template and ratified rubric carry instructions. Dossier content is delimited as data. The parser validates structure, scale, and evidence references; free-text rationale inside a judge output can never alter the tolerance decision.

**Recomputation is deterministic; re-sampling is not.** Anyone can recompute an AppraisalReport from its recorded attempts and plan. Re-running the judge is a new event and may yield a different report; that is expected and is not a basis for overwriting the first record.

---

## 19. Open questions

### Gate

1. **Normative instrument syntax** — Is YAML the normative text, or is strict JSON + JSON Schema the ratified form with YAML as a projection only? How are LLM token questions, evidence needs, and resolution policies expressed in it?
2. **Regex dialect for `matches`** — RE2 subset vs JS RegExp vs host-specific; required for cross-language verdict equality (§14.1, criterion 11).
3. **Batch coverage helper** — Do we ship an official `exactly-one` / `all-matches` helper beside `verify`, or leave it to every caller?
4. **`gt` / `lt`** — Add or refuse until a real rule demands them?

### LLM instruments in Gate

5. **LLM-resolved token types in v1** — Boolean semantic predicates first, or also enum classification and numeric extraction from day one? Which numeric units, rounding, and precision declarations are normative?
6. **Closed resolution algebra** — Which agreement and precision conditions are in the vocabulary: unanimity, supermajority threshold, identical value, `maxDelta`, relative error, per-profile vs pooled? How are honest abstentions counted toward `minValid` and agreement? This must be fixed for cross-implementation conformance of `resolveToken`.
7. **Grounding strength** — Must every concrete token reading cite an evidence part and exact span/quote, or a normalized reference? Deterministic validation can check that a citation exists and matches text; what additional automated checks are required before accepting a reading as grounded?
8. **Evidence sufficiency vs honest abstention** — When the bundle lacks a declared evidence kind, the runner refuses to call the instrument (`missing_evidence`). When the evidence is present but does not settle the question, the instrument may abstain. Which cases require abstention rather than a `false` finding, and how is that explained in the token question template?
9. **Default model-backed toolchain** — Which provider adapters and structured-output mechanisms ship as reference implementations under `./models`? Do we standardize on JSON-schema-constrained output, tool calling, or both? How are prompt templates for token questions and rubric grading versioned and tested?
10. **Gate calibration and cost** — What calibration against human reviewers is required before an instance authorizes an LLM token resolver for a hard rule? May resolution policy differ by stakes or rule type, and how are sampling costs bounded?

### Appraisal

11. **Rubric schema and scales** — Start with a single bounded numeric or ordinal dimension per standard, or allow multi-dimensional vectors in v1? What exact anchors and evidence-reference schema are normative?
12. **Closed tolerance algebra** — Which summary statistics and conditions are in the closed vocabulary: min/max, mean, median, quantiles, range, standard deviation, agreement proportion, per-judge vs pooled? This must be fixed for cross-implementation conformance.
13. **Sampling design** — v1 assumes a fixed `samplesPerJudge` per pinned profile for both Gate token resolution and Appraisal grading. Are sequential or adaptive sampling with declared stopping rules in scope later, and what statistical validity must they carry?
14. **Instrument kinds in v1** — Model instruments only first, or model and human under the same profile contract from day one? What calibration against human panels is required before an instance authorizes a model profile for Gate tokens or Appraisal standards?
15. **Statistical reproducibility target** — Seed is not bitwise reproduction. What test (e.g. distributional tolerance over repeated runs) must an adapter pass, and how are provider-side model updates detected and certified?
16. **Evidence retention and privacy** — Do results carry raw model outputs and quoted evidence, sealed references, or digests only? How does this respect CANON's record-visibility and forgetting constraints when a host erases identifiable data?
17. **Panel weighting and disagreement** — If several instruments are used, are they always separate readings with a breakdown, or may a ratified policy declare weights or consensus requirements across profiles?
18. **Package layout** — This revision assumes one `@canon/proof` package with `./gate`, `./appraisal`, `./runner`, and `./models` subpaths. Should reference adapters remain in the main package or move to a separate companion package?

---

**Two-layer thesis (summary):** A CANON-series system should be able to ask two different questions of one shared, LLM-powered module. For hard rules it asks for a proof: LLM instruments read evidence, extract typed values, and resolve semantic tokens; a deterministic resolver turns recorded readings into cited facts or `unresolved`; a pure kernel applies the ratified logic and returns a portable verdict. For evaluative standards it asks for an accountable judgment: LLM judges grade a ratified rubric, and a deterministic tolerance decision turns their readings into `pass`, `fail`, or `unknown` — with variance beyond tolerance voiding the determination rather than hiding it. Both layers lean on models for judgment; neither lets a model write, rewrite, or finalize the rule.


---

## 20. v0.4 Implementation Addendum (2026-12)

The v0.3 requirements above remain as design background. Where an old normative sketch, field shape, or open question conflicts with this section, the implemented v0.4 contracts and exported TypeScript types are authoritative. See the [README](./README.md) for usage and the complete verification chain. This section records seven hardening changes and their normative consequences.

1. **Closed transcript replay.** Pure `resolveToken` / `appraise` are no longer aggregators that accept whatever attempts they are given. Input must contain exactly one attempt for every planned `(profile, sampleIndex)` slot. Missing or duplicate slots, out-of-range indices, unauthorized profiles, unknown fields, wrong seeds/digests/failure classes, and off-type or off-scale values are rejected with `MALFORMED_ATTEMPT` (or an unauthorized-attempt error) instead of producing a decision. A valid transcript supplied out of order is normalized to planned order without mutating caller-owned objects. Runners always record the complete planned design, including placeholder attempts for refusals, timeouts, and drift.
2. **Instrument pins are content-bound.** A model profile's `promptId` + `promptDigest` must match the canonical digest of the real system/user template bodies in the registry. `outputSchema` and `parser` are digest-bearing `ArtifactRef`s. The Gate output-schema digest is computed from the actual generated schema for that token type; parser digests cover the real shipped function source and identity; Appraisal uses its own prompt, schema, and parser. Cross-task, fabricated, or stale pins fail `define*Plan` validation and are checked again by the reference adapter before any fetch.
3. **Models do not see decision policy.** A Gate token crossing `JudgePort` is a minimal allow-list view containing `id/type/source/question/evidence` and optional enum values/unit, with no `resolution`. The Appraisal criterion is `Standard` without `tolerance`. Policy stays with the host and pure decision layer. `src/instruments/judge.ts` is authoritative for the JudgeRequest and policy-free task types.
4. **Per-sample seeds and request commitments.** `params.seed` is a base, not a seed reused for every request. For each model sample `i`, the effective seed is the first 8 hex digits (an unsigned 32-bit integer) of `SHA-256(canonical({schedule:"canonproof.sample-seed",scheduleVersion:1,profileId,profileVersion,baseSeed:params.seed??null,sampleIndex:i}))`. The base may be omitted; sample 0 is derived as well. Every call records its effective `seed` and the digest of its complete policy-free `requestDigest`. Providers may ignore seeds, and distinct seeds do not by themselves guarantee statistically independent samples.
5. **Closed declarations.** Unknown fields in tokens, resolution/tolerance conditions, rules, rubrics/scales, profiles, plans, and attempts are no longer silently dropped. A typo becomes a load-time validation issue or a malformed-record rejection. Model profiles require authentic pins; human profiles may declare only their permitted fields.
6. **Output commitments and archivable decisions.** Successful `TokenReading` / `Reading` values preserve their `rawOutput` preimage and satisfy `rawDigest = digest(canonical(rawOutput))`; drift- or parse-failed invalid attempts preserve the same commitment when raw output was received. `GateResult` binds rule, schema, and plan digests; its verdict binds rule, completed Case, and evidence digest when evidence exists. Every Appraisal report, including `missing_context`, carries a `reportDigest` over all other fields. `createGateRecord` / `createAppraisalRecord` seal only verified results and add a record digest. Given only archived JSON, `verifyGateRecord` / `verifyAppraisalRecord` validate plans, reconstruct evidence/dossiers, enforce complete transcripts, resolve citations, verify faithful raw-output-to-reading parsing, rebuild policy-free request digests and materialized facts or report summary/checks, and recompute final verdict/report. Archives include raw output, so hosts must apply appropriate privacy and retention controls.
7. **Transport and distribution boundaries.** The adapter timeout covers connection/header acquisition, error-body reads, and successful response-body parsing. Non-2xx statuses other than 408/504 are transport failures; truncation at the token limit and an unusable missing message field are transport failures; `content_filter` and explicit refusal are refusals. Success requires a nonempty reported runtime model identifier; absence is never silently accepted as "no drift detected." The package is version `0.4.0`, no longer `private`, adds the `./records` export and pre-publication hooks, and includes tests for raw commitments, strict replay, pin rejection, policy isolation, seed diversity, stalled response bodies, and archive tampering. The project is licensed under MITNC-1.0 (MIT + NO CLAUDE License), copyright 2026 larrymou; see [LICENSE](./LICENSE) for controlling terms. MITNC-1.0 is source-available, not OSI-approved open source, because it excludes Anthropic, PBC and defined related parties.

**Unchanged normative boundaries.** The v1 Gate Kleene semantics, phase ordering, settled-fail priority, Appraisal stability veto over accept/reject, the rule that invalid attempts are not negative grades, and the requirement that every planned judge contribute valid readings are unchanged. What changed is that inputs must be complete, pins must be authentic, and records must be faithful and recomputable. `unknown` is not `fail`; an honest abstention is not invalid. Deterministic recomputation does not replace new sampling, and a `reportDigest` does not turn resampling into the same event.

**Security statement.** Canonical digests and record verification provide content integrity, traceability, and detection of inconsistent edits. They are not identity authentication, trusted time, or protection against complete rewriting. A party able to rewrite every field and recompute every digest can produce another internally consistent record. Non-repudiation requires host controls outside the trust boundary: signatures/HMACs, careful key custody, transparency logs, WORM storage, timestamps, and access control. Archive verification proves citations exist in frozen evidence/dossiers and reports are faithful to the recorded raw readings; it does not prove semantic correctness or real-world truth of the inputs.

**Open issues beyond v0.4.** A portable authoring syntax, an independent second implementation in another language, calibration and seed-adherence measurements on real providers, an independent security audit, multi-language SDKs, signer identity and key rotation, archive privacy/deletion policy, weighted panels, adaptive sampling, additional dimensions, and additional token types remain future work. Generated fixtures are not independent certification. The manual normative tables are independent of generated expectations but still use generated inputs; full cross-implementation certification requires a separate implementation and evaluation on real models.
