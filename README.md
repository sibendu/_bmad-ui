# BMAD UI

This local BMAD UI workspace is based on the original [`lorenzogm/bmad-ui`](https://github.com/lorenzogm/bmad-ui) project. This copy has been adapted for the SaaS monorepo workflow in `C:\workspace\AI\ai_specdrivendev\bmad\saas_monorepo`, especially for newer BMAD output folders and Codex-based agent execution.

## Run Locally

From normal Windows Command Prompt:

```cmd
cd /d <path>\_bmad-ui

pnpm install

set "BMAD_PROJECT_ROOT=<project_path>" e.g. set "BMAD_PROJECT_ROOT=C:\..\saas_monorepo"

set "BMAD_AGENT_COMMAND_TEMPLATE=codex.cmd exec --model {model} {reasoningArgs} --cd {projectRoot} --dangerously-bypass-approvals-and-sandbox --color never - ^< {promptFile}"

set BMAD_AGENT_COMMAND_TEMPLATE

echo %BMAD_AGENT_COMMAND_TEMPLATE%

pnpm dev
```

Open the local Vite URL printed by `pnpm dev`.

If you change environment variables, stop and restart `pnpm dev`; Vite reads these values at process startup.

## Environment Variables

`BMAD_PROJECT_ROOT`

Required when `_bmad-ui` is outside the project it should track. Points to the actual BMAD project root containing `_bmad-output`, `AGENTS.md`, source code, and project docs.

`BMAD_AGENT_COMMAND_TEMPLATE`

Command template used when the UI launches an agent session. Supported placeholders include:

- `{model}`
- `{reasoningArgs}`
- `{projectRoot}`
- `{promptFile}`

`BMAD_UI_PROJECT_STATE_DIR`

Optional. Overrides where UI state is stored. By default, state is stored in this `_bmad-ui` folder under `agents/` and `artifacts/`.

## Local Changes From Upstream

- Added recursive BMAD artifact detection so Epics, Stories, PRD, Architecture, and other outputs are found inside dated `_bmad-output` subfolders (as produced from BMad 6.10 - latest update installed in July 2026).
- Added `BMAD_PROJECT_ROOT` support so this UI can run outside the target project while tracking the selected project.
- Added optional `BMAD_UI_PROJECT_STATE_DIR` support to separate UI state from the tracked project.
- Updated runtime command execution for Codex CLI, including `{projectRoot}` and `{reasoningArgs}` placeholders.
- Added GPT-5 model options used by Codex CLI, including `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`, `gpt-5.5`, `gpt-5.4`, and `gpt-5.4-mini`.
- Added configurable reasoning effort support for GPT-5 style models.
- Fixed project/session filtering so the UI does not show BMAD UI project artifacts when tracking the SaaS monorepo.
- Updated Board, Setup, Epics, Stories, Docs, Workflow, and Analytics data paths to use the configured project root consistently.
- Improved session log handling so completed agent output remains visible instead of appearing to hang or truncate.
- Added analytics parsing for Codex CLI `tokens used` log footers and display support for total-only token usage.
- Added scan-boundary guidance so agents avoid `node_modules`, `_bmad-ui`, `_bmad-output`, `.venv`, generated folders, and other high-noise directories unless explicitly needed.

## Useful Commands

Build and type-check:

```cmd
pnpm run build
```

Run one session-sync pass:

```cmd
pnpm run sync-sessions:once
```

Run the full local check suite:

```cmd
pnpm run check
```
