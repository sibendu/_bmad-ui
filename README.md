# ADLC Dashboard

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

When this template uses `codex exec`, the dashboard now auto-enables structured `--json` telemetry capture for live sessions. Human-readable session logs are still preserved in the UI, while token analytics are sourced from the structured Codex event stream.

`BMAD_UI_PROJECT_STATE_DIR`

Optional. Overrides the base directory where UI state is stored.

State is now automatically scoped per tracked project using `BMAD_PROJECT_ROOT`, so sessions, logs, notes, links, and dependency overrides are stored under a derived folder like:

```text
<BMAD_UI_PROJECT_STATE_DIR>\projects\<derived-project-key>\
```

If omitted, the base directory defaults to this `_bmad-ui` folder.

## Agent Catalog Conversations

In local mode, select the chat icon on an agent's catalog card to open its chat. Each project keeps one conversation per agent. Follow-up messages use the earlier exchanges for context. Select **Reset chat** when the agent is idle to delete the saved conversation and start fresh. The selected agent's BMAD skill must be available to the configured runner.

Chat uses the dashboard's default model and the tools and permissions configured for the runner. Review your draft before sending. The microphone uses your browser's speech recognition and adds editable text to the same message box. Browser support and permission settings determine whether dictation is available.

## Documentation Folders

The Documentation page always includes the project root `README.md`. Additional documentation roots are configured from a project-level YAML file:

[bmad-ui.config.yaml](C:/workspace/AI/ai_specdrivendev/bmad/saas_monorepo/bmad-ui.config.yaml)

Example:

```yaml
documentation:
  includeFolders:
    - docs
    - _bmad-output
    - design-artifacts
```

Each listed folder is scanned recursively for `.md` files. Paths must be relative to `BMAD_PROJECT_ROOT`.

## Story Targeting

For story-targeted runs, the most reliable form is the full story id, for example:

```text
1-6-protected-routes-session-validation
```

The dashboard now also understands prompt references like:

```text
Story 1.6
```

This is especially useful for `bmad-quick-dev`, which can now infer the full story id from the prompt text.

## UI Customization

UI title and theme tokens are configured in:

[ui-config.ts](C:/workspace/AI/ai_specdrivendev/bmad/_bmad-ui/ui-config.ts)

You can customize:

- App title via `APP_TITLE`
- Default theme via `DEFAULT_THEME_MODE`
- Light and dark theme colors via `UI_THEME_TOKENS`
- Sidebar, panel, accent, and shadow colors independently for each theme via the expanded token set in `ui-config.ts`

The top-right theme toggle switches between `dark` and `light`, with `dark` as the default.

## Local Changes From Upstream

- Added recursive BMAD artifact detection so Epics, Stories, PRD, Architecture, and other outputs are found inside dated `_bmad-output` subfolders (as produced from BMad 6.10 - latest update installed in July 2026).
- Added `BMAD_PROJECT_ROOT` support so this UI can run outside the target project while tracking the selected project.
- Added optional `BMAD_UI_PROJECT_STATE_DIR` support to separate UI state from the tracked project.
- Updated runtime command execution for Codex CLI, including `{projectRoot}` and `{reasoningArgs}` placeholders.
- Updated **Run Agent** to offer GPT-6.2 Sol (default), GPT-6.2 Astra, GPT-6.1 Terra, GPT-6.1 Sol, GPT-6 Astra, GPT-6 Sol, GPT-6 Luna, and GPT-5.6 Luna with their supported Codex reasoning levels.
- Added prompt-based story-id inference for `bmad-quick-dev`, including human references like `Story 1.6`.
- Fixed epics fallback parsing so epic-level status lines do not overwrite the preceding story status on the Board.
- Fixed project/session filtering so the UI does not show BMAD UI project artifacts when tracking the SaaS monorepo.
- Updated Board, Setup, Epics, Stories, Docs, Workflow, and Analytics data paths to use the configured project root consistently.
- Added project-level YAML configuration for Documentation roots so the Docs page can include `docs`, `_bmad-output`, `design-artifacts`, or other configured folders.
- Improved session log handling so completed agent output remains visible instead of appearing to hang or truncate.
- Added analytics parsing for Codex CLI `tokens used` log footers and display support for total-only token usage.
- Added `ADLC Dashboard` branding, an icon-based top-right light/dark theme toggle, and configurable theme colors through `ui-config.ts`.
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
