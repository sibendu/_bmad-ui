import { createRoute, Link } from "@tanstack/react-router"
import { AGENT_CATALOG, type AgentEntry } from "../lib/agent-catalog"
import { IS_LOCAL_MODE, PROD_DISABLED_TITLE } from "../lib/mode"
import { rootRoute } from "./__root"

function ConversationIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
      viewBox="0 0 24 24"
      width="18"
    >
      <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H5l1.6-3.2A7.5 7.5 0 1 1 20 11.5Z" />
      <path d="M9 11.5h7" />
    </svg>
  )
}

function AgentCard(props: { agent: AgentEntry }) {
  const { agent } = props
  const chatLabel = `Start conversation with ${agent.name}`
  return (
    <div
      className="panel"
      style={{
        padding: "1.5rem",
        border: "1px solid var(--panel-border)",
        borderRadius: "0.5rem",
        display: "flex",
        flexDirection: "column",
        gap: "0.5rem",
      }}
    >
      <div className="agent-card-header">
        <span aria-hidden="true" className="agent-card-icon">
          {agent.icon}
        </span>
        <div>
          <h3 className="agent-card-name">{agent.name}</h3>
          <span className="agent-card-title">{agent.title}</span>
        </div>
        {IS_LOCAL_MODE ? (
          <Link
            aria-label={chatLabel}
            className="agent-conversation-link"
            params={{ agentId: agent.id }}
            title={chatLabel}
            to="/agents/$agentId/chat"
          >
            <ConversationIcon />
          </Link>
        ) : (
          <button
            aria-label={chatLabel}
            className="agent-conversation-link"
            disabled
            title={PROD_DISABLED_TITLE}
            type="button"
          >
            <ConversationIcon />
          </button>
        )}
      </div>
      <div style={{ fontSize: "0.8rem", color: "var(--muted)", fontStyle: "italic" }}>
        {agent.role}
      </div>
      <div style={{ fontSize: "0.875rem", color: "var(--text)", opacity: 0.85 }}>
        {agent.description}
      </div>
      <div
        style={{
          marginTop: "auto",
          fontSize: "0.75rem",
          color: "var(--muted)",
          borderTop: "1px solid rgba(151, 177, 205, 0.12)",
          paddingTop: "0.5rem",
          opacity: 0.7,
        }}
      >
        {agent.id}
      </div>
    </div>
  )
}

function AgentsPage() {
  return (
    <div style={{ padding: "2rem" }}>
      <h2
        style={{
          fontSize: "1.5rem",
          fontWeight: 700,
          color: "var(--text)",
          marginBottom: "0.5rem",
        }}
      >
        Agent Catalog
      </h2>
      <p style={{ color: "var(--muted)", marginBottom: "2rem" }}>
        Specialized AI agents that power the BMAD multi-agent workflow system.
      </p>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 300px), 1fr))",
          gap: "1.25rem",
        }}
      >
        {AGENT_CATALOG.map((agent) => (
          <AgentCard agent={agent} key={agent.id} />
        ))}
      </div>
    </div>
  )
}

export const agentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/agents",
  component: AgentsPage,
})
