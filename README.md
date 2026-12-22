# CanonProof v0.4

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)][mitnc]

> CANON owns governance, rule-making, execution, and audit. CanonProof is an **independent, domain-neutral judgment module** that constrains factual disputes and qualitative evaluations into reviewable readings, then produces faithful, determinate, recomputable, and archivable decisions.

**Gate** lets a model only read evidence and propose typed facts; a purely deterministic kernel applies the hard rule. **Appraisal** lets a model only grade a ratified rubric; a deterministic tolerance policy returns `pass`, `fail`, or `unknown`. Models do not write rules, do not see tolerance thresholds, and never issue the final decision themselves. Building on the earlier implementation, v0.4 adds authentic instrument binding, policy isolation, per-sample seeds, closed-object validation, raw-output commitments, self-contained archives, and independent verification.

For the original requirements, see [canonproof.md](./canonproof.md). Where v0.3 sketches differ from the implementation, the [v0.4 implementation addendum](./canonproof.md#20-v04-implementation-addendum-2026-12) is authoritative.

## Status

- Package `@canon/proof`, version `0.4.0`: ESM, Node.js >= 20, zero runtime dependencies.
- The package is no longer marked `private` and can be built and packed. It is licensed under the [MIT + NO CLAUDE License (MITNC-1.0)][mitnc], copyright 2026 larrymou; see [LICENSE](./LICENSE) for the controlling terms. MITNC-1.0 grants MIT-style permissions to everyone except its defined Excluded Parties (Anthropic, PBC, affiliates, and related actors) and is source-available, **not OSI-approved open source**. The package has not been published to npm.
- Subpath exports: `@canon/proof`, `/gate`, `/appraisal`, `/runner`, `/models`, `/records`, and read-only metadata at `/package.json`.
- 97 automated tests cover strict transcript replay, authentic prompt/schema/parser binding, policy isolation, per-sample seeds, closed-object validation, adapter timeout and response integrity, raw-output commitments, archive verification, manual normative vectors, and existing behavior.
- The reference adapter is a transport for OpenAI-compatible Chat Completions. Tests inject mock `fetch` implementations and **do not call a real paid model service**. Production use requires host-provided credentials and network access, a calibrated and version-pinned model, and evaluations against that real model.
- This module does not include a YAML/DSL parser, authoring UI, key management, timestamp/signature services, ledger persistence, or appeal workflows.

```bash
npm install
npm test                  # build and run node:test
npm run typecheck
npm run test:conformance  # generated regression contracts + manual normative vectors
npm run fixtures          # maintainers: regenerate fixtures/ from the current implementation
npm pack --dry-run        # inspect the actual package contents
```

Build output goes to `dist/`; fixtures are standalone JSON artifacts and are not used in runtime computation.

## Gate quick start

```ts
import {
  GATE_TOKEN_PARSER_REF,
  CanonProofValidationError,
  createEvidenceBundle,
  createGateRecord,
  createOpenAICompatibleAdapter,
  defineGatePlan,
  defineSchema,
  gateTokenOutputSchemaRef,
  runGate,
  templatePromptDigest,
  verifyGateRecord,
  GATE_TOKEN_PROMPT_ID,
  GATE_TOKEN_PROMPT_VERSION,
  type JudgeProfile,
  type LlmTokenDef,
  type Rule,
} from "@canon/proof"

const amountToken: LlmTokenDef = {
  id: "requested_amount",
  type: "number",
  source: "llm",
  question: "What total amount is requested in the budget?",
  evidence: ["budget"],
  resolution: {
    id: "amount-agreement",
    version: "1",
    samplesPerJudge: 3,
    minValid: 3,
    agreement: [{ stat: "maxDelta", op: "lte", value: 1 }],
  },
}

const schema = defineSchema([
  amountToken,
  { id: "track", type: "enum", enumValues: ["research", "operations"] },
])

const profile: JudgeProfile = {
  id: "amount-reader",
  version: "1",
  kind: "model",
  model: "your-model-id",
  modelVersion: "your-model-id@2026-01-01", // pin an immutable version
  promptId: GATE_TOKEN_PROMPT_ID,
  promptDigest: templatePromptDigest(GATE_TOKEN_PROMPT_ID, GATE_TOKEN_PROMPT_VERSION),
  params: { temperature: 0, seed: 17 }, // base seed; each sample gets a derived seed
  outputSchema: gateTokenOutputSchemaRef(amountToken), // bound to the actual token JSON Schema
  parser: GATE_TOKEN_PARSER_REF,                       // bound to the actual parser implementation
}

const plan = defineGatePlan(schema, { requested_amount: [profile] })

const rule: Rule = {
  id: "G-1",
  version: "1",
  intent: "Research requests of at most 10000 are in scope.",
  requires: ["requested_amount", "track"],
  all: [
    { fact: "requested_amount", op: "lte", value: 10000 },
    { fact: "track", op: "in", value: ["research"] },
  ],
  any: [],
  none: [],
}

const evidence = createEvidenceBundle([
  { id: "budget", kind: "budget", content: "Total requested amount: 9840 USD." },
])

const port = createOpenAICompatibleAdapter({
  baseUrl: "https://your-provider.example/v1",
  apiKey: process.env.MODEL_API_KEY!, // injected by the host; never store in profiles, rules, or archives
})

const result = await runGate(
  rule,
  { id: "case-1", facts: { track: { status: "observed", value: "research" } }, evidence },
  plan,
  port,
)

result.verdict.status // "pass" | "fail" | "unknown"
result.verdict.ruleDigest
result.verdict.caseDigest
result.verdict.evidenceDigest
result.case.facts     // completed Case; LLM tokens can only be materialized by a resolution
result.resolutions    // for each dependent LLM token: complete attempts, summaries, checks, status/reason

const record = createGateRecord(rule, plan, result)
const issues = verifyGateRecord(JSON.parse(JSON.stringify(record))) // self-contained replay
if (issues.length > 0) throw new CanonProofValidationError("Gate record failed verification", issues)
```

The raw model output is a JSON object (a JSON string or a single fenced JSON block is also accepted):

```json
{ "value": 9840, "evidence": [{ "partId": "budget", "quote": "9840" }] }
```

- `value` must match the token type. `null` is an honest abstention: a valid reading that supplies no value.
- A concrete value requires at least one citation. Each citation must name a part in the frozen evidence bundle, and its kind must be among the token's declared `evidence` kinds. `quote` must be an exact substring. `start`/`end` are supported only on string evidence and must agree with `quote`. Giving only `partId` denotes the whole part.
- Extra fields, wrong types, invalid enum values, non-JSON output, missing citations, and fabricated citations become classified `InvalidAttempt` records. They are never counted as `0`, `false`, or a negative grade.
- If the evidence lacks a kind the token requires, no model is called and the token gets an unresolved `missing_evidence` resolution.

## Appraisal quick start

```ts
import {
  APPRAISAL_OUTPUT_SCHEMA_REF,
  APPRAISAL_PARSER_REF,
  APPRAISAL_PROMPT_ID,
  APPRAISAL_PROMPT_VERSION,
  createAppraisalRecord,
  createDossier,
  defineAppraisalPlan,
  runAppraisal,
  templatePromptDigest,
  verifyAppraisalRecord,
  type JudgeProfile,
  type Standard,
} from "@canon/proof"

const standard: Standard = {
  id: "S-1",
  version: "1",
  intent: "A published rationale explains the action in terms a member can follow.",
  rubric: {
    dimension: "clarity",
    scale: { type: "integer", min: 1, max: 5 },
    anchors: {
      "1": "Opaque; no reason stated.",
      "3": "Main reason stated; some terms unexplained.",
      "5": "Reason, evidence and stated limits are all clear to a member.",
    },
    evidence: "required",
  },
  context: ["rationale_text"],
  tolerance: {
    id: "clarity-tolerance",
    version: "1",
    samplesPerJudge: 5,
    minValid: 4,
    stability: [{ stat: "range", op: "lte", value: 2 }],
    accept: [{ stat: "median", op: "gte", value: 4 }],
    reject: [{ stat: "median", op: "lte", value: 2 }],
  },
}

const judge: JudgeProfile = {
  id: "clarity-judge",
  version: "1",
  kind: "model",
  model: "your-model-id",
  modelVersion: "your-model-id@2026-01-01",
  promptId: APPRAISAL_PROMPT_ID,
  promptDigest: templatePromptDigest(APPRAISAL_PROMPT_ID, APPRAISAL_PROMPT_VERSION),
  params: { temperature: 0, seed: 23 },
  outputSchema: APPRAISAL_OUTPUT_SCHEMA_REF,
  parser: APPRAISAL_PARSER_REF,
}

const plan = defineAppraisalPlan(standard, [judge])
const dossier = createDossier({
  id: "dossier-1",
  subject: "We publish the dataset because it benefits the public; our reasoning is clear.",
  context: [{ id: "rationale", kind: "rationale_text", content: "The rationale states the benefit and its limits." }],
})

const report = await runAppraisal(plan, dossier, port)
const archived = createAppraisalRecord(plan, dossier, report)
const problems = verifyAppraisalRecord(JSON.parse(JSON.stringify(archived)))
```

The model outputs `{ "value": 4, "evidence": [{ "partId": "$subject", "quote": "clear" }] }`. `$subject` is the reserved subject reference; other `partId` values refer to dossier context parts. When a context kind required by the standard is missing, the result is `unknown / missing_context`, no judge is called, and the result is still a complete report with a `reportDigest`.

## Boundaries and new contracts

### 1. Instruments receive the task, not the decision policy

| Request type | Fields actually sent to the port | Explicitly excluded |
|---|---|---|
| `GateTokenJudgeRequest` | `kind`, effective `profile`, `gateTokenInstrument(token)` fields `id/type/source/question/evidence` plus optional `enumValues/unit`, `schemaDigest`, `evidence`, `sampleIndex` | `resolution` (sample count, `minValid`, agreement thresholds), tolerance policy, final verdict |
| `AppraisalJudgeRequest` | `kind`, effective `profile`, `appraisalCriterion(standard)` fields `id/version/intent/rubric/context`, `dossier`, `sampleIndex` | `tolerance` (`samplesPerJudge`, `minValid`, stability/accept/reject), final decision |

`gateTokenInstrument` and `appraisalCriterion` are minimal-disclosure allow-list copiers. Templates render only these policy-free views. Adjudication thresholds are applied later by the host in the pure aggregation stage, so a model cannot adjust its reading based on the passing line. Evidence is presented as **untrusted data** and cannot issue instructions. `evidence`/`dossier` remain complete task inputs because citation grounding and request digests require them.

### 2. Prompts, output schemas, and parsers are content-addressed instruments

- `templatePromptDigest(id, version)` no longer hashes only names. It resolves the built-in `PROMPT_DEFINITIONS` and hashes the actual `systemTemplate` and `userTemplate` bodies with canonical SHA-256. Unknown ids/versions throw. `renderedPromptDigest(task, messages)` digests the rendered messages separately.
- Gate and Appraisal are distinct task constants; using one for the other fails at load time.
- `outputSchema` and `parser` are `ArtifactRef` values of the form `{id, version, digest}`. The Gate schema pin is `gateTokenOutputSchemaRef(token)`, which digests the actual JSON Schema generated for that token type (boolean, enum, number, etc. produce different digests). Appraisal pins `APPRAISAL_OUTPUT_SCHEMA_REF`, the digest of its actual output schema. Parser pins (`GATE_TOKEN_PARSER_REF` / `APPRAISAL_PARSER_REF`) digest the shipped parser implementation, including its function source and identity.
- `defineGatePlan` / `defineAppraisalPlan` validate every model profile; the reference adapter calls `instrumentBindingIssues` again **before any network request**. Fabricated prompt ids/digests, wrong schemas, wrong parsers, or cross-task pins never reach transport. Digests follow the real implementation across builds, so applications should use the exported constants/functions rather than hard-code hashes.

### 3. Every planned sample has its own seed and request commitment

- For a model profile, `deriveSampleSeed(profile, sampleIndex)` deterministically takes the first 8 hex digits of `SHA-256(canonical({schedule:"canonproof.sample-seed",scheduleVersion:1,profileId,profileVersion,baseSeed:params.seed??null,sampleIndex}))` as an unsigned 32-bit integer. Sample 0 also uses a derived seed. `profile.params.seed` is only a base input and is never mutated.
- Even without `params.seed`, each sample in the plan receives a distinct deterministic seed. `profileForSample` returns a new profile carrying the effective seed. Human profiles do not use model sampling.
- Every attempt, including invalid ones, records `seed` and `requestDigest = SHA-256(canonical(actual JudgeRequest))`. The request digest binds the effective profile, per-sample seed, policy-free task, complete evidence/dossier, and `sampleIndex`. `rawDigest` separately commits to the raw model output.
- Seeds are reproducibility settings, **not a guarantee that a provider honors them**. `temperature: 0` also does not guarantee independent samples. The reference adapter forwards the derived `seed` along with `temperature`, `top_p`, and `max_tokens`. Production deployments should choose parameters based on the real model's variability and retain every attempt.

### 4. Declarations use closed-object validation; unknown fields are never silently dropped

Tokens, resolution policies, rule conditions, tolerance conditions, rubric/scale/anchors, judge profiles, plans, recorded attempts, and archive objects are checked against field allow-lists. Misspelling `minValidPerJudge` as `minValidPerjudge`, writing `maxTokens` in model params, or adding an unknown key to a token produces a path-bearing validation issue or `MALFORMED_ATTEMPT` rather than being discarded by a normalizer. `validate*` returns `{valid:true}` or a nonempty `Issue[]`; failed `define*` throws `CanonProofValidationError`; runners revalidate the supplied plan before calling the port and reject tampered plans with `INVALID_PLAN`.

### 5. Strict replay requires the complete planned matrix; malformed records never produce a decision

`resolveToken(plan, tokenId, evidenceDigest, attempts)` and `appraise(plan, dossierDigest, attempts)` require:

- **Exactly one** attempt for every authorized `(judgeProfileId, judgeProfileVersion, sampleIndex)` slot. Missing, duplicate, out-of-range, and unauthorized-profile attempts are rejected. Invalid attempts still occupy their slot and appear as `InvalidAttempt`; failed samples cannot be omitted to let the remaining samples pass.
- Matching identity, version, and digest metadata; `seed` equal to the derived seed for that profile and sample; boolean `valid`; only fields appropriate to that attempt kind; valid failure classification; and a semantic `version_drift` claim that agrees with the reported runtime version versus the model pin. A non-drift failure claiming a drifted runtime version must be recorded as `version_drift`.
- For a successful reading, a canonicalizable `rawOutput` preimage satisfying `rawDigest === SHA-256(canonical(rawOutput))`. Malformed readings, format-valid digests without a preimage, and digests that do not match their output throw `CanonProofError` (`MALFORMED_ATTEMPT` and related codes) and never enter aggregation.
- Successful results are normalized into planned slot order without freezing the caller's attempts. Runner results are deeply frozen. A complete, valid transcript supplied out of order replays canonically. Appraisal also requires finite scores inside the scale, integers for integer/ordinal scales, and at least one citation when evidence is required.
- The pure aggregators validate structure and commitments only. Full citation resolution needs the evidence, so archive verifiers redo lexical grounding and check that each preserved raw output faithfully maps to its recorded reading (see below).

### 6. Digest binding, self-contained archives, and independent verification

- `GateResult` carries `ruleDigest`, `schemaDigest`, and `planDigest`; its `verdict` binds the normalized rule digest, completed case digest, and, when evidence exists, `evidenceDigest`. Every `AppraisalReport` (including `missingContextReport`) carries `reportDigest = SHA-256(canonical(all fields except reportDigest))`.
- Successful readings retain `rawOutput` (the model's raw string or the structured object returned by a custom port) and `rawDigest`. Drifted and parse-failed attempts also preserve their raw-output commitment. Pure transport/refusal/timeout failures have no preimage and only a failure classification. Archives therefore contain raw model output and should be protected according to its sensitivity.
- `createGateRecord(rule, plan, result)` and `createAppraisalRecord(plan, dossier, report)` verify first, then deep-copy, freeze, and return `{format, formatVersion:"1", ..., digest}`, where `digest` covers every other field. Invalid results cannot be sealed.
- `verifyGateRecord(record)` / `verifyAppraisalRecord(record)` return `Issue[]`; an empty array means verified. They depend only on the record itself and the current CanonProof implementation, not on execution-time memory, models, the network, or external evidence stores.

**Gate verification reconstruction.** A record contains the rule, complete plan, result, and completed Case with its evidence bundle. The verifier revalidates plan/rule, rebuilds and compares evidence digests, and checks external fact types. For every dependent LLM token it requires exactly one resolution: absent evidence must correspond to the zero-call `missing_evidence` resolution; otherwise it strictly recomputes `resolveToken` from recorded attempts and requires the normalized result to match exactly. Each successful reading must reparse from its `rawOutput` to the same value and citations; citations must resolve inside the recorded evidence to allowed kinds. `requestDigest` is rebuilt from the record's authorized profile, effective per-sample seed, policy-free token, schema digest, and evidence. Rejected parse outputs must replay as the same failure classification; drifted outputs are checked for their raw commitment. Finally it verifies that LLM facts were materialized only as `derived/unresolved` with resolution-digest provenance, the Case matches exactly, and `verify` reproduces all checks, verdict, and metadata.

**Appraisal verification reconstruction.** A record contains the complete plan, dossier, and report. The verifier rebuilds the dossier from its subject/context parts and checks every digest and `reportDigest`. With missing context, the report must exactly equal the deterministic missing-context report. Otherwise it strictly recomputes `appraise` from the complete attempts; each reading must reparse from `rawOutput` to the same value and citations, citations must ground in the recorded dossier and satisfy the evidence requirement, and `requestDigest` is rebuilt from the recorded profile/seed/policy-free standard/dossier. The entire report (statistics, breakdown, checks, status/reason, panel, attempts, `reportDigest`) must match canonical recomputation field for field.

**Security boundary (important).** Digests and self-contained verification provide integrity, traceability, and faithful recomputation; they are **not source authentication or protection against a full rewrite**. Someone with write access who changes every field consistently (including `rawOutput`, statistics, `reportDigest`, and the record `digest`) can construct a different internally consistent record that passes pure verification. Without a private key or external trust anchor, software alone cannot distinguish the original record from a fully rewritten consistent one. Verification also establishes that citations exist in the evidence and readings are faithful to the recorded provider output; it does not establish that a model's semantic judgment is correct or that a dossier reflects reality. For non-repudiation or trusted time, the host must sign or HMAC record/report digests outside the trust boundary, manage keys carefully, and use transparency logs, WORM storage, trusted timestamps, and access controls. Keys must never be placed in archives or rules.

## Pure functions and impure entry points

| Pure function (no I/O, clock, randomness, or model calls) | Purpose |
|---|---|
| `evaluate` / `verify` | Single-condition Kleene three-valued evaluation; two-phase deterministic Gate kernel |
| `resolveToken` | Strictly validate a complete LLM token transcript and resolve it deterministically to a value or unresolved |
| `appraise` | Strictly validate a complete transcript and compute a digest-bearing report under the TolerancePolicy |
| `createGateRecord` / `createAppraisalRecord` | Verify and then create a deeply frozen, self-contained, digest-bound archive |
| `verifyGateRecord` / `verifyAppraisalRecord` | Independently recompute an archive from first principles and return issues |
| `verifyGateResult` / `verifyAppraisalReport` | Same recomputation for an unsealed rule/plan/result or plan/dossier/report |
| `gateTokenInstrument` / `appraisalCriterion` | Minimal task views with policy removed |
| `deriveSampleSeed` / `profileForSample` | Deterministic schedule for effective per-sample seeds |
| `define*` / `validate*` / `normalize*` | Closed-object load-time validation, normalization, and freezing |
| `rulebook.verify(case)` / `rulebook.verifyOne(id, case)` | Pure batch/single verification bound to the rulebook digest |

| Impure entry point | Purpose |
|---|---|
| `runGate(rule, input, plan, port)` | Validate plan/rule, freeze evidence, sample only dependent LLM tokens, preserve raw-output and request commitments, strictly resolve, materialize derived facts, and verify |
| `runAppraisal(plan, dossier, port)` | Validate plan, freeze and check dossier, check required context, sample by profile and derived seed, preserve every attempt and raw output, and strictly appraise |

Models and humans are called only through `JudgePort.read(request)`; `src/models/` is a replaceable reference transport. Choosing model versions, handling credentials, retaining raw output, retries, budgets, and concurrency belong to the host. This module does not automatically retry or silently fill missing samples.

## Fixed v1 semantics of this implementation

The open questions in the original requirements are resolved by the following public, testable rules.

### Gate

- Operators: `present`, `eq`, `neq`, `in`, `matches`, `gte`, `lte`. `matches` is only for string tokens and uses JavaScript `RegExp` without flags; `gte`/`lte` are only for numbers. `any` is DNF: outer OR of inner AND branches.
- Phase 1: any required token that is `missing` or `unresolved` yields `unknown` with `checks: []`; no condition is evaluated. `unresolved` lists every unresolved token referenced by the rule (including optional); `missing` lists only missing required tokens. In phase 2, only a settled `fail` outranks `unknown`. A missing optional token is closed-world `false`; an unresolved optional token is `unknown`.
- Rule dependencies are all required tokens plus optional tokens appearing in `all`/`any`/`none`. An optional token that is declared but unused by every condition is inert: never called, materialized, listed in `resolutions`, or listed in `unresolved`.
- `agreement` is the mode's share of concrete readings; `"unanimous"` normalizes to `{stat:"agreement",op:"gte",value:1}`. Boolean/string/enum tokens allow only `agreement`. They resolve to the mode when all conditions hold and the mode is unique; a tied mode is `unresolved / indeterminate`.
- Numbers allow `agreement`, `maxDelta`, `range`, `min`, `max`, `mean`, `median`, and `stdev`. When all conditions pass, the resolved value is the median of concrete readings (average of the two middle values for an even count). `maxDelta` and `range` are identical.
- `minValid` counts concrete readings only. An honest abstention (`null`) is valid and counted as an abstention, but does not count toward `minValid` or enter the agreement denominator. Multiple profiles pool concrete readings for statistics while retaining per-profile distributions and counts.
- Order: insufficient concrete readings yields `instrument_drift` if drift evidence exists, otherwise `insufficient_valid_readings`; any false agreement condition yields `tolerance_exceeded`; unknown checks or no unique value yield `indeterminate`. Partial drift or invalidity does not poison a resolution if enough unaffected valid readings satisfy the policy.
- `InvalidAttempt.failure` is closed: `refused | timeout | transport_error | malformed_output | schema_violation | evidence_missing | ungrounded_citation | version_drift`. Drift is a reported runtime version different from the pin; without a reported version it cannot be detected. The reference adapter now rejects responses missing a model identifier. An apparently valid reading whose reported version differs from the pin is normalized to a drift invalid attempt. LLM entries supplied in input `facts` are ignored and cannot fabricate derived facts.

### Appraisal

- Each standard has one numeric dimension of type `integer | ordinal | number`; integer/ordinal require whole-number values. `anchors` maps numeric grades to ratified text and requires at least one entry. `context` is a list of required context kinds.
- Allowed statistics: `min`, `max`, `range`, `mean`, `median`, `stdev` (population standard deviation), and `agreement`. Operators: `gte | lte | gt | lt | eq | neq`.
- All stability, accept, and reject checks are computed over pooled valid scores and included in the report. Any failed stability check yields `unknown / tolerance_exceeded`, even if accept happens to hold. When stable, all-true accept with not-all-true reject yields `pass`; all-true reject with not-all-true accept yields `fail`; both all true or both not all true yields `unknown / indeterminate`.
- Every profile needs at least one valid reading. Optional `tolerance.minValidPerJudge` (between 1 and `samplesPerJudge`) raises the per-profile floor. Overall valid readings below `minValid` or any profile below its floor yields `unknown`: `instrument_drift` when drift prevents a determination, otherwise `insufficient_valid_readings`. One judge's refusals or timeouts cannot be silently replaced by another judge's readings. Invalid attempts are never negative grades.
- Reports contain distribution, byProfile, statistics, checks, attempts, status/reason, panel, plan/standard/tolerance/dossier digests, and `reportDigest`; reports from archival creation are deeply frozen. Recomputing the same transcript is deterministic. Resampling creates a new report and never overwrites an old one.

## Canonicalization and digests

`canonicalize` serializes JSON-like data with lexicographically sorted keys, omits object properties whose value is `undefined`, normalizes `-0` to `0`, and rejects non-finite numbers, `undefined` array elements, cycles, and non-plain objects/class instances. `canonicalDigest` is SHA-256 over canonical UTF-8 JSON, formatted as `sha256:<64 lowercase hex>`. `canonicalClone` also removes non-canonical values; `deepFreeze` recursively freezes.

Digest domains include prompt bodies, output schemas, parser references, token schemas, GatePlan, Standard, AppraisalPlan, EvidenceBundle, Dossier, JudgeRequest, rawOutput, TokenResolution/GateResult verdicts, AppraisalReport, and archive records. Each object has its own semantic structure even when fields look similar. A digest is not a cryptographic signature.

## Reference adapter

`createOpenAICompatibleAdapter({baseUrl, apiKey, fetch, timeoutMs, headers})` accepts only model profiles with a pinned `modelVersion` and a pin matching the actual task:

- It sends the `model` alias, rendered system/user messages, `response_format:{type:"json_object"}`, and the sampling parameters declared on the profile, including the runner's effective per-sample derived seed. The API key is used only in the Authorization header and never in archives.
- One `AbortController` and timer cover `fetch` connection setup, HTTP headers, reading non-2xx error bodies, and parsing successful response bodies. The previous header-only timeout defect is fixed: a stalled response body times out with `JudgeTimeoutError`. `finally` clears the timer.
- Network errors, non-2xx HTTP statuses other than 408/504, non-JSON or malformed envelopes, and missing `choices[0]` or assistant message become `JudgeTransportError` (`transport_error`). HTTP 408/504 and abort-like errors become `JudgeTimeoutError` (`timeout`). `finish_reason:"content_filter"` or a nonempty `message.refusal` becomes `JudgeRefusalError` (`refused`).
- `finish_reason:"length"` is a truncated transport failure, not something to parse speculatively as JSON. Array assistant content joins only text parts. **A successful response must carry a nonempty `payload.model`**; otherwise it is a transport failure rather than an accepted reading that evades drift detection by omitting a version. The adapter returns only `{output, actualModelVersion}`. JSON extraction, type/schema validation, and citation grounding all remain on the CanonProof side.

## Code layout

| Path | Contents |
|---|---|
| `src/gate/` | Vocabulary, rules, Kleene evaluation, `verify`, strict `resolveToken`, `defineGatePlan`, `runGate` |
| `src/appraisal/` | Standard, Dossier, TolerancePolicy, strict `appraise`, `reportDigest`, `defineAppraisalPlan`, `runAppraisal` |
| `src/instruments/` | Evidence grounding, policy-free Judge contracts, prompt/schema/parser registry with authentic pins, strict attempt validation, raw-output commitments, statistics, seed scheduling |
| `src/models/` | Hardened OpenAI-compatible reference adapter |
| `src/records.ts` | Archive types, `create*Record`, and first-principles `verify*Record`/`verify*Result` |
| `src/validate.ts` | Closed-object load-time validation and normalization |
| `src/rulebook.ts` / `src/canonical.ts` / `src/errors.ts` | Rulebook, canonicalization/digests/freezing, error types |
| `fixtures/` | Generated regression contracts (three result families) |
| `test/normative-records.test.ts` | Independent manual normative expectation tables, malformed and forged-record tests |
| `scripts/generate-fixtures.mjs` | Maintainer script regenerating fixtures from the current build; not used at runtime |

## Load-time validation API

- `validateToken`, `validateTokens`, `validateResolutionPolicy(policy, tokenType?)`. Omitting `tokenType` allows numeric precision statistics and agreement; supplying a categorical type allows only categorical agreement.
- `validateRule`, `validateGateRules`, `validateRulebook`, `validateStandard`, `validateTolerance`, `validateJudgeProfile`, `validateGatePlan`, `validateAppraisalPlan`. They return `{valid:true}` or a nonempty `Issue[]`. Failed `define*` throws `CanonProofValidationError`. Malformed standards (for example missing tolerance), invalid `minValidPerJudge`, unknown fields, invalid regular expressions, and invalid digest/schema/parser references all use this path without leaking raw `TypeError`s.
- `gateTokenOutputSchemaRef(token)`, `APPRAISAL_OUTPUT_SCHEMA_REF`, `GATE_TOKEN_PARSER_REF`, `APPRAISAL_PARSER_REF`, `expectedPromptDigestForTask`, and `instrumentBindingIssues(profile, task, token?)` let definitions and adapters share instrument-binding checks.

## Conformance, negative vectors, and tests

Generated fixtures catch output and digest regressions quickly but **cannot alone establish normative independence**, because the generator shares implementation code. Two layers of evidence coexist:

- `fixtures/gate-verdicts.json` (6 verdicts), `fixtures/token-resolutions.json` (7 resolutions), and `fixtures/appraisal-reports.json` (6 reports). The generator writes inputs plus expected canonical objects/digests using the current implementation; tests reload the inputs from JSON, independently call the pure functions, and compare every canonical value and digest. v0.4 updates profile pins, derived seeds, `requestDigest`, raw-output commitments, and verdict/report digests. After a normative change, run `npm run fixtures` and manually review changes to expected decisions and structure.
- `test/normative-records.test.ts` hard-codes the expected status/reason/value for each Gate/token/Appraisal case. Its decision oracle does not read computed generator expectations. It still uses generated input transcripts, so it is a manual normative oracle over generated inputs, not a complete second implementation in another language or a certification.
- `test/records.test.ts` covers complete planned slots; missing, duplicate, forged `rawDigest`, and missing preimages; fabricated citations; inconsistent edits even after resealing digests; rewritten materialized facts/verdicts/reports; raw output unfaithful to the recorded value; missing evidence/context; purely mechanical rules; verifiable archives of runner-recorded rejected raw outputs and drift; and zero-call rejection of tampered plans.
- `test/instruments-upgrade.test.ts` covers authentic prompt-body digests, fake prompt/schema/parser pins and cross-task pins rejected before adapter transport, absence of resolution/tolerance from requests, per-sample seeds and request digests, deterministic derivation without a declared base seed, stalled response-body timeout, missing model identity and `length` truncation rejection, and unknown-field rejection at each layer.

`npm test` builds and runs everything. `npm run test:conformance` runs only generated consistency checks and the manual normative tables. All tests are offline, deterministic, and make no live model calls.

## Distribution and remaining boundaries

- `package.json` exports `./records` (and read-only package metadata). `files` includes only `dist/src`, `fixtures`, `README.md`, and the requirements document `canonproof.md` (no tests or scripts). `prepack` rebuilds, `prepublishOnly` runs the full test suite, and `sideEffects:false` is declared. `npm pack --dry-run` shows the tarball contents.
- The project is licensed under **MITNC-1.0 (MIT + NO CLAUDE License)**. [LICENSE](./LICENSE) contains the official license text with the project copyright line; `package.json` uses npm's `"SEE LICENSE IN LICENSE"` form and identifies the custom SPDX reference as `LicenseRef-MITNC-1.0`. MITNC-1.0 is source-available, not an OSI-approved open-source license, because it excludes Anthropic, PBC and defined related parties. It is not legal advice. Publishing to npm still requires confirming scope ownership, version policy, support channels, and a security disclosure process; `npm publish` has not been run.
- Model readings are probabilistic evidence, not objective truth. Lexical quote/span grounding proves only that a citation exists in the frozen input, not that the model reasoned correctly. Domains needing stronger assurance should combine multiple profiles, cross-check evidence, route to human review where appropriate, and evaluate false-accept/false-reject behavior on real models.
- Self-contained archives retain raw model output. Deployments with privacy, confidentiality, or data-minimization obligations should keep archives in controlled storage and define retention, deletion, and signing-key rotation policies.

[mitnc]: https://github.com/the-shop/mitnc
