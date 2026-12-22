import type { TolerancePolicy } from "./tolerance.js"

export type ScaleType = "integer" | "number" | "ordinal"

export interface Rubric {
  /** v1 supports one bounded numeric/ordinal dimension per standard. */
  dimension: string
  scale: { type: ScaleType; min: number; max: number }
  /** Map from numeric grade (as a string key) to its ratified anchor description. */
  anchors: Record<string, string>
  evidence: "required" | "optional"
}

export interface Standard {
  id: string
  version: string
  /** Ratified plain-text purpose. */
  intent: string
  rubric: Rubric
  /** Required context kinds that must be present in the Dossier. */
  context: string[]
  tolerance: TolerancePolicy
}
