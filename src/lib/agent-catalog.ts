export type AgentEntry = {
  id: string
  name: string
  title: string
  icon: string
  role: string
  description: string
}

export const AGENT_CATALOG: AgentEntry[] = [
  {
    id: "bmad-agent-analyst",
    name: "Mary",
    title: "Business Analyst",
    icon: "📊",
    role: "Strategic Business Analyst + Requirements Expert",
    description:
      "Market research, competitive analysis, requirements elicitation, domain expertise",
  },
  {
    id: "bmad-agent-tech-writer",
    name: "Paige",
    title: "Technical Writer",
    icon: "📚",
    role: "Technical Documentation Specialist + Knowledge Curator",
    description: "Documentation, Mermaid diagrams, standards compliance, concept explanation",
  },
  {
    id: "bmad-agent-pm",
    name: "John",
    title: "Product Manager",
    icon: "📋",
    role: "Product Manager",
    description: "PRD creation, requirements discovery, stakeholder alignment, user interviews",
  },
  {
    id: "bmad-agent-ux-designer",
    name: "Sally",
    title: "UX Designer",
    icon: "🎨",
    role: "User Experience Designer + UI Specialist",
    description: "User research, interaction design, UI patterns, experience strategy",
  },
  {
    id: "bmad-agent-architect",
    name: "Winston",
    title: "Architect",
    icon: "🏗️",
    role: "System Architect + Technical Design Leader",
    description: "Distributed systems, cloud infrastructure, API design, scalable patterns",
  },
  {
    id: "bmad-agent-dev",
    name: "Amelia",
    title: "Developer Agent",
    icon: "💻",
    role: "Senior Software Engineer",
    description: "Story execution, test-driven development, code implementation",
  },
]

export function getCatalogAgent(id: string) {
  return AGENT_CATALOG.find((agent) => agent.id === id)
}
