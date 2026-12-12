const V7_WORKFLOWS: Record<string, [skill: string, task?: string]> = {
  "bmad-help": ["bmad"],
  "bmad-quick-dev": ["bmad-build", "Use the oneshot route for this request."],
  "bmad-dev-story": [
    "bmad-build",
    "Build the selected story and record its build outcome in its v7 ticket plan.",
  ],
  "bmad-create-story": [
    "bmad-agent-po",
    "Refine the selected story into an implementation-ready ticket. Record readiness using the Method ticket workflow.",
  ],
  "bmad-create-epics-and-stories": [
    "bmad-agent-po",
    "Break the initiative into ordered epics and stories, with requirements and prerequisites.",
  ],
  "bmad-check-implementation-readiness": [
    "bmad-agent-po",
    "Check implementation readiness and report gaps in requirements, architecture, and tickets.",
  ],
  "bmad-sprint-planning": [
    "bmad-agent-po",
    "Plan the implementation order, readiness, and prerequisites in the active initiative's ticket tree.",
  ],
  "bmad-sprint-status": [
    "bmad-agent-po",
    "Report status and next work from the active initiative's ticket tree without changing it.",
  ],
  "bmad-correct-course": [
    "bmad-agent-po",
    "Assess the scope changes and propose corrections to the active initiative and its tickets.",
  ],
  "bmad-create-prd": ["bmad-agent-pm", "Create the product requirements document."],
  "bmad-edit-prd": ["bmad-agent-pm", "Update the existing product requirements document."],
  "bmad-validate-prd": [
    "bmad-agent-pm",
    "Validate the existing product requirements document and report issues.",
  ],
  "bmad-product-brief": ["bmad-agent-analyst", "Create a product brief."],
  "bmad-prfaq": ["bmad-agent-analyst", "Prepare the product PR/FAQ."],
  "bmad-create-architecture": [
    "bmad-agent-architect",
    "Create or update the initiative's architecture document.",
  ],
  "bmad-create-ux-design": [
    "bmad-agent-ux-designer",
    "Create or update the initiative's UX design.",
  ],
  "bmad-domain-research": [
    "bmad-deep-recon",
    "Research the product's domain and record evidence and sources.",
  ],
  "bmad-market-research": [
    "bmad-deep-recon",
    "Research the market, customers, and competitors and record evidence and sources.",
  ],
  "bmad-technical-research": [
    "bmad-deep-recon",
    "Research the technical options and record evidence and sources.",
  ],
  "bmad-document-project": [
    "bmad-project-context",
    "Document the current project and its implementation conventions.",
  ],
  "bmad-generate-project-context": ["bmad-project-context"],
  "bmad-agent-tech-writer": [
    "bmad-facilitate",
    "Facilitate the requested technical writing or documentation work.",
  ],
  "bmad-checkpoint-preview": ["bmad-walkthrough"],
  "bmad-distillator": [
    "bmad-ingest",
    "Distill the source material into concise, reusable project knowledge.",
  ],
  "bmad-index-docs": ["bmad-ingest", "Ingest and organize the project documentation."],
  "bmad-shard-doc": ["bmad-shard-pro"],
  "bmad-review-adversarial-general": ["bmad-review", "Review adversarially."],
  "bmad-review-edge-case-hunter": ["bmad-review", "Focus on edge cases and failure modes."],
  "bmad-editorial-review-prose": ["bmad-review", "Review prose for clarity and correctness."],
  "bmad-editorial-review-structure": ["bmad-review", "Review the structure of the document."],
  "bmad-testarch-atdd": [
    "bmad-tea",
    "Prepare failing acceptance tests from the story's requirements.",
  ],
  "bmad-testarch-automate": ["bmad-tea-automate"],
  "bmad-testarch-ci": ["bmad-tea", "Set up the requested CI test and quality gates."],
  "bmad-testarch-framework": ["bmad-tea-framework"],
  "bmad-testarch-nfr": ["bmad-tea-nfr"],
  "bmad-testarch-test-design": ["bmad-tea-test-design"],
  "bmad-testarch-test-review": ["bmad-tea-test-review"],
  "bmad-testarch-trace": ["bmad-tea-trace"],
}

export function v7Workflow(skill: string): { skill: string; task?: string } {
  const [replacement, task] = Object.hasOwn(V7_WORKFLOWS, skill) ? V7_WORKFLOWS[skill] : [skill]
  return { skill: replacement, task }
}
