import type { EvidenceBundle } from "../instruments/evidence.js"

export type FactStatus = "observed" | "derived" | "missing" | "unresolved"

export interface Fact {
  value?: unknown
  status: FactStatus
  /** Optional provenance label/digest. Resolved LLM tokens carry the resolution digest. */
  provenance?: string
}

export interface Case {
  id: string
  facts: Record<string, Fact>
  evidence?: EvidenceBundle
}

/** Input to runGate: a partial case. LLM-token facts are always produced by the runner. */
export interface GateInput {
  id?: string
  facts?: Record<string, Fact>
  evidence?: EvidenceBundle
}
