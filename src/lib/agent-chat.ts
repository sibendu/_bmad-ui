export const MAX_AGENT_MESSAGE_LENGTH = 16_000

type AgentChatTurnInput = {
  id: string
  message: string
}

export type AgentChatTurn = AgentChatTurnInput &
  (
    | { status: "pending" }
    | { status: "complete"; reply: string }
    | { status: "failed"; error: string }
  )

export type AgentChat = { turns: AgentChatTurn[] }
