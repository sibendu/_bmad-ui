export const DEFAULT_MODEL = "gpt-6.2-sol"
export const DEFAULT_REASONING_EFFORT = "high"

export type ReasoningEffortId = "low" | "medium" | "high" | "xhigh" | "max" | "ultra"

export type ReasoningEffortOption = {
  id: ReasoningEffortId
  label: string
}

export type ReasoningParameterConfig = {
  parameterName: string
  defaultEffort: ReasoningEffortId
  effortLevels: readonly ReasoningEffortOption[]
  commandTemplate: "codex-config"
}

export type ModelOption = {
  id: string
  label: string
  reasoning?: ReasoningParameterConfig
}

const STANDARD_REASONING_EFFORTS = [
  { id: "low", label: "Light" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra High" },
] as const satisfies readonly ReasoningEffortOption[]

const LEGACY_REASONING_CONFIG = {
  parameterName: "model_reasoning_effort",
  defaultEffort: DEFAULT_REASONING_EFFORT,
  effortLevels: STANDARD_REASONING_EFFORTS,
  commandTemplate: "codex-config",
} as const satisfies ReasoningParameterConfig

const LUNA_REASONING_CONFIG = {
  ...LEGACY_REASONING_CONFIG,
  effortLevels: [...STANDARD_REASONING_EFFORTS, { id: "max", label: "Max" }],
} as const satisfies ReasoningParameterConfig

const GPT6_REASONING_CONFIG = {
  ...LUNA_REASONING_CONFIG,
  effortLevels: [...LUNA_REASONING_CONFIG.effortLevels, { id: "ultra", label: "Ultra" }],
} as const satisfies ReasoningParameterConfig

export const AVAILABLE_MODELS = [
  { id: DEFAULT_MODEL, label: "GPT-6.2 Sol", reasoning: GPT6_REASONING_CONFIG },
  { id: "gpt-6.2-astra", label: "GPT-6.2 Astra", reasoning: GPT6_REASONING_CONFIG },
  { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", reasoning: GPT6_REASONING_CONFIG },
  { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", reasoning: GPT6_REASONING_CONFIG },
  { id: "gpt-6-astra", label: "GPT-6 Astra", reasoning: GPT6_REASONING_CONFIG },
  { id: "gpt-6-sol", label: "GPT-6 Sol", reasoning: GPT6_REASONING_CONFIG },
  { id: "gpt-6-luna", label: "GPT-6 Luna", reasoning: LUNA_REASONING_CONFIG },
  { id: "gpt-5.6-luna", label: "GPT-5.6 Luna", reasoning: LUNA_REASONING_CONFIG },
] as const satisfies readonly ModelOption[]

// Keep reasoning settings available when restarting sessions with older models.
const LEGACY_MODEL_IDS = new Set([
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.5",
  "gpt-5.4",
  "gpt-5.4-mini",
])

export function getModelOption(model: string): ModelOption | null {
  return AVAILABLE_MODELS.find((option) => option.id === model) ?? null
}

export function getReasoningConfigForModel(model: string): ReasoningParameterConfig | null {
  return (
    getModelOption(model)?.reasoning ??
    (LEGACY_MODEL_IDS.has(model) ? LEGACY_REASONING_CONFIG : null)
  )
}

export function getDefaultReasoningEffort(model: string): ReasoningEffortId | null {
  return getReasoningConfigForModel(model)?.defaultEffort ?? null
}

export function getReasoningParameterName(model: string): string {
  return getReasoningConfigForModel(model)?.parameterName ?? ""
}

export function isReasoningEffortAllowed(model: string, effort: string): boolean {
  const config = getReasoningConfigForModel(model)
  return Boolean(config?.effortLevels.some((option) => option.id === effort))
}

function quoteTomlString(value: string): string {
  return `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`
}

export function buildReasoningCommandArgs(model: string, effort: string | null): string {
  const config = getReasoningConfigForModel(model)
  if (!config || !effort || !isReasoningEffortAllowed(model, effort)) {
    return ""
  }

  if (config.commandTemplate === "codex-config") {
    return `-c ${config.parameterName}=${quoteTomlString(effort)}`
  }

  return ""
}
