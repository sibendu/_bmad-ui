import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createRoute, Link, notFound } from "@tanstack/react-router"
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react"
import { type AgentEntry, getCatalogAgent } from "../lib/agent-catalog"
import { type AgentChat, MAX_AGENT_MESSAGE_LENGTH } from "../lib/agent-chat"
import { IS_LOCAL_MODE, PROD_DISABLED_TITLE } from "../lib/mode"
import { useDictation } from "../lib/use-dictation"
import { rootRoute } from "./__root"

async function requestChat(path: string, options?: RequestInit): Promise<AgentChat> {
  const response = await fetch(path, options)
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new Error(body?.error || "Could not reach the agent. Try again.")
  }
  return response.json()
}

function AgentChatHeader({ agent, children }: { agent: AgentEntry; children?: ReactNode }) {
  return (
    <header className="chat-topbar">
      <div className="chat-topbar-left">
        <Link className="chat-back-link" to="/agents">
          ← Agent Catalog
        </Link>
        <span aria-hidden="true">{agent.icon}</span>
        <h1 className="chat-topbar-skill">{agent.name}</h1>
        <span className="chat-topbar-meta">{agent.title}</span>
      </div>
      {children && <div className="chat-topbar-right">{children}</div>}
    </header>
  )
}

function ChatMessage({
  name,
  icon,
  text,
  user,
}: {
  name: string
  icon: string
  text: string
  user?: boolean
}) {
  const role = user ? "user" : "agent"
  return (
    <div className={`chat-bubble chat-bubble-${role}`}>
      <div aria-hidden="true" className={`chat-bubble-avatar chat-bubble-avatar-${role}`}>
        {icon}
      </div>
      <div className="chat-bubble-body">
        <p className="chat-bubble-role">{name}</p>
        <div className="chat-bubble-content">{text}</div>
      </div>
    </div>
  )
}

function AgentConversation({ agent }: { agent: AgentEntry }) {
  const queryClient = useQueryClient()
  const queryKey = ["agent-chat", agent.id]
  const path = `/api/agent-chat/${agent.id}`
  const chat = useQuery({
    queryKey,
    queryFn: ({ signal }) => requestChat(path, { signal }),
    refetchInterval: ({ state }) => (state.data?.turns.at(-1)?.status === "pending" ? 1000 : false),
  })
  const [draft, setDraft] = useState("")
  const draftRequest = useRef<{ id: string; message: string } | null>(null)
  const transcript = useRef<HTMLElement>(null)
  const dictation = useDictation((text) => {
    setDraft((current) =>
      (current && !/\s$/.test(current) ? `${current} ${text}` : current + text).slice(
        0,
        MAX_AGENT_MESSAGE_LENGTH
      )
    )
  })
  const dictating = dictation.status !== "idle"
  const send = useMutation({
    mutationFn: (input: { id: string; message: string }) =>
      requestChat(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      }),
    onSuccess: async (history, input) => {
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData(queryKey, history)
      draftRequest.current = null
      setDraft((current) => (current.trim() === input.message ? "" : current))
    },
    onError: () => queryClient.invalidateQueries({ queryKey }),
  })
  const reset = useMutation({
    mutationFn: () => requestChat(path, { method: "DELETE" }),
    onSuccess: async (history) => {
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData(queryKey, history)
      draftRequest.current = null
      setDraft("")
      send.reset()
    },
    onError: () => queryClient.invalidateQueries({ queryKey }),
  })
  const turns = chat.data?.turns
  const working = turns?.at(-1)?.status === "pending"
  const busy = working || send.isPending || reset.isPending || dictating
  const actionError = reset.error ?? send.error

  useEffect(() => {
    const messages = transcript.current
    if (turns?.length && messages) messages.scrollTop = messages.scrollHeight
  }, [turns])

  function handleSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const message = draft.trim()
    if (!message || !chat.data || busy) return
    if (draftRequest.current?.message !== message) {
      draftRequest.current = { id: crypto.randomUUID(), message }
    }
    reset.reset()
    send.mutate(draftRequest.current)
  }

  return (
    <>
      <AgentChatHeader agent={agent}>
        <button
          className="ghost chat-topbar-toggle"
          disabled={!turns?.length || busy}
          onClick={() => {
            if (window.confirm(`Permanently delete the saved chat with ${agent.name}?`)) {
              reset.mutate()
            }
          }}
          title={working ? `Wait for ${agent.name} to finish before resetting the chat` : undefined}
          type="button"
        >
          {reset.isPending ? "Resetting…" : "Reset chat"}
        </button>
      </AgentChatHeader>
      <section aria-label="Conversation" className="chat-messages-area" ref={transcript} role="log">
        {!turns && chat.isPending && <p className="chat-empty-state">Loading conversation…</p>}
        {!turns && chat.isError && (
          <div className="chat-empty-state">
            <p>{chat.error.message}</p>
            <button className="ghost" onClick={() => void chat.refetch()} type="button">
              Try again
            </button>
          </div>
        )}
        {turns?.length === 0 && <p className="chat-empty-state">Send a message to {agent.name}.</p>}
        {turns?.map((turn) => (
          <div className="agent-chat-turn" key={turn.id}>
            <ChatMessage icon="U" name="You" text={turn.message} user />
            {turn.status === "complete" && (
              <ChatMessage icon={agent.icon} name={agent.name} text={turn.reply} />
            )}
            {turn.status === "failed" && (
              <p className="chat-error" role="alert">
                {turn.error}
              </p>
            )}
          </div>
        ))}
        {working && (
          <p className="agent-chat-status" role="status">
            {agent.name} is working…
          </p>
        )}
      </section>
      <footer className="chat-input-footer">
        {actionError && (
          <p className="chat-error" role="alert">
            {actionError.message}
          </p>
        )}
        {dictation.error && (
          <p className="chat-error" role="alert">
            {dictation.error}
          </p>
        )}
        {dictating && (
          <p className="agent-chat-status" role="status">
            {dictation.status === "listening" ? "Listening…" : "Finishing dictation…"}
            {dictation.interim && ` ${dictation.interim}`}
          </p>
        )}
        <form className="chat-input-form agent-chat-form" onSubmit={handleSend}>
          <textarea
            aria-label={`Message ${agent.name}`}
            maxLength={MAX_AGENT_MESSAGE_LENGTH}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }}
            placeholder={`Message ${agent.name}…`}
            readOnly={dictating || reset.isPending}
            rows={2}
            value={draft}
          />
          <button
            aria-label={dictating ? "Stop dictation" : "Use microphone"}
            aria-pressed={dictating}
            className="ghost agent-chat-mic"
            disabled={!dictation.supported || dictation.status === "stopping" || reset.isPending}
            onClick={dictation.toggle}
            title={
              dictation.supported
                ? dictating
                  ? "Stop dictation"
                  : "Use microphone"
                : "Dictation is unavailable in this browser"
            }
            type="button"
          >
            {dictating ? "Stop" : "🎙"}
          </button>
          <button className="cta" disabled={!draft.trim() || !chat.data || busy} type="submit">
            Send
          </button>
        </form>
      </footer>
    </>
  )
}

function AgentChatPage() {
  const agent = agentChatRoute.useLoaderData()
  return (
    <main className="chat-layout agent-chat-layout">
      {IS_LOCAL_MODE ? (
        <AgentConversation agent={agent} key={agent.id} />
      ) : (
        <>
          <AgentChatHeader agent={agent} />
          <p className="chat-empty-state">{PROD_DISABLED_TITLE}</p>
        </>
      )}
    </main>
  )
}

export const agentChatRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/agents/$agentId/chat",
  loader: ({ params }) => {
    const agent = getCatalogAgent(params.agentId)
    if (!agent) throw notFound()
    return agent
  },
  component: AgentChatPage,
})
