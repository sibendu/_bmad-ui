export const DEFAULT_MODEL = "gpt-5.5"
export const DEFAULT_REASONING_EFFORT = "high"

export type ReasoningEffortId = "low" | "medium" | "high" | "xhigh"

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

export const GPT5_REASONING_EFFORTS = [
  { id: "low", label: "Light" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "xhigh", label: "Extra High" },
] as const satisfies readonly ReasoningEffortOption[]

export const GPT5_REASONING_CONFIG = {
  parameterName: "model_reasoning_effort",
  defaultEffort: DEFAULT_REASONING_EFFORT,
  effortLevels: GPT5_REASONING_EFFORTS,
  commandTemplate: "codex-config",
} as const satisfies ReasoningParameterConfig

export const AVAILABLE_MODELS = [
  { id: "gpt-5.6-sol", label: "GPT-5.6 Sol", reasoning: GPT5_REASONING_CONFIG },
  { id: "gpt-5.6-terra", label: "GPT-5.6 Terra", reasoning: GPT5_REASONING_CONFIG },
  { id: "gpt-5.6-luna", label: "GPT-5.6 Luna", reasoning: GPT5_REASONING_CONFIG },
  { id: "gpt-5.5", label: "GPT-5.5", reasoning: GPT5_REASONING_CONFIG },
  { id: "gpt-5.4", label: "GPT-5.4", reasoning: GPT5_REASONING_CONFIG },
  { id: "gpt-5.4-mini", label: "GPT-5.4 Mini", reasoning: GPT5_REASONING_CONFIG },
] as const satisfies readonly ModelOption[]

export function getModelOption(model: string): ModelOption | null {
  return AVAILABLE_MODELS.find((option) => option.id === model) ?? null
}

export function getReasoningConfigForModel(model: string): ReasoningParameterConfig | null {
  return getModelOption(model)?.reasoning ?? null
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
