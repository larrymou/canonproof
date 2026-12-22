import { canonicalDigest } from "../canonical.js"
import type { LlmTokenDef } from "../gate/schema.js"
import {
  APPRAISAL_OUTPUT_JSON_SCHEMA,
  APPRAISAL_OUTPUT_SCHEMA_VERSION,
  APPRAISAL_OUTPUT_SCHEMA_ID,
  GATE_TOKEN_OUTPUT_SCHEMA_ID,
  GATE_TOKEN_OUTPUT_SCHEMA_VERSION,
  gateTokenJsonSchema,
  templatePromptDigest,
  type InstrumentTask,
} from "./templates.js"
import type { ArtifactRef, JudgeProfile } from "./judge.js"
import { parseAppraisalOutput, parseGateTokenOutput } from "./reading.js"

/** Versioned parser implementation. Its digest covers the actual parser functions shipped in this build. */
function parserRef(id: string, version: string, implementations: readonly unknown[]): ArtifactRef {
  const source = implementations.map((implementation) => Function.prototype.toString.call(implementation))
  const digest = canonicalDigest({ kind: "canonproof.parser", id, version, source })
  return Object.freeze({ id, version, digest })
}

export const GATE_TOKEN_PARSER_REF: ArtifactRef = parserRef("canonproof.structured-parser", "1", [
  parseGateTokenOutput,
])
export const APPRAISAL_PARSER_REF: ArtifactRef = parserRef("canonproof.structured-parser", "1", [
  parseAppraisalOutput,
])

export const STRUCTURED_PARSER_REFS: readonly ArtifactRef[] = Object.freeze([
  GATE_TOKEN_PARSER_REF,
  APPRAISAL_PARSER_REF,
])

export function gateTokenOutputSchemaRef(token: Pick<LlmTokenDef, "type" | "enumValues">): ArtifactRef {
  return {
    id: GATE_TOKEN_OUTPUT_SCHEMA_ID,
    version: GATE_TOKEN_OUTPUT_SCHEMA_VERSION,
    digest: canonicalDigest(gateTokenJsonSchema(token)),
  }
}

export const APPRAISAL_OUTPUT_SCHEMA_REF: ArtifactRef = Object.freeze({
  id: APPRAISAL_OUTPUT_SCHEMA_ID,
  version: APPRAISAL_OUTPUT_SCHEMA_VERSION,
  digest: canonicalDigest(APPRAISAL_OUTPUT_JSON_SCHEMA),
})

export function parserRefForTask(task: InstrumentTask): ArtifactRef {
  return task === "gate_token" ? GATE_TOKEN_PARSER_REF : APPRAISAL_PARSER_REF
}

export function expectedPromptDigestForTask(task: InstrumentTask): string {
  return task === "gate_token"
    ? templatePromptDigest("canonproof.gate-token", "1")
    : templatePromptDigest("canonproof.appraisal", "1")
}

function sameRef(left: ArtifactRef | undefined, right: ArtifactRef): boolean {
  return left !== undefined && left.id === right.id && left.version === right.version && left.digest === right.digest
}

export interface InstrumentBindingIssue {
  field: "promptId" | "promptDigest" | "outputSchema" | "parser"
  message: string
}

/**
 * Check that a model profile pins the actual prompt, output schema and parser for a task.
 * A pinned digest is accepted only if it is the digest of the implemented artifact.
 */
export function instrumentBindingIssues(
  profile: JudgeProfile,
  task: InstrumentTask,
  token?: Pick<LlmTokenDef, "type" | "enumValues">,
): InstrumentBindingIssue[] {
  if (profile.kind !== "model") return []
  const issues: InstrumentBindingIssue[] = []
  const expectedPromptId = task === "gate_token" ? "canonproof.gate-token" : "canonproof.appraisal"
  if (profile.promptId !== expectedPromptId) {
    issues.push({
      field: "promptId",
      message: `promptId must identify the registered ${task} prompt (${expectedPromptId})`,
    })
  }
  if (profile.promptDigest !== expectedPromptDigestForTask(task)) {
    issues.push({
      field: "promptDigest",
      message: `promptDigest does not match the actual ${task} prompt template`,
    })
  }
  const expectedSchema =
    task === "gate_token" && token !== undefined
      ? gateTokenOutputSchemaRef(token)
      : task === "appraisal"
        ? APPRAISAL_OUTPUT_SCHEMA_REF
        : undefined
  if (expectedSchema !== undefined && !sameRef(profile.outputSchema, expectedSchema)) {
    issues.push({
      field: "outputSchema",
      message: `outputSchema must pin the implementation digest for the ${task} output schema`,
    })
  }
  if (!sameRef(profile.parser, parserRefForTask(task))) {
    issues.push({
      field: "parser",
      message: `parser must pin the implementation digest for the ${task} parser`,
    })
  }
  return issues
}
