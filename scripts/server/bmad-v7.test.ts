import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { v7Workflow } from "../../src/lib/bmad-workflows.js";
import { getV7Project, getV7Story, loadV7Tree, v7StoryDependencies } from "./bmad-v7.js";
import { loadSprintOverview, summarizeSprint } from "./sprint/summarize.js";

const fixtures: string[] = [];

async function fixture(files: Record<string, string>) {
  const root = await mkdtemp(path.join(tmpdir(), "bmad-ui-tickets-"));
  fixtures.push(root);
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content, "utf8");
  }
  return root;
}

afterEach(async () => {
  for (const root of fixtures.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("BMad v7 project data", () => {
  it("keeps migrated story IDs and dependencies, and uses the plan status", async () => {
    const root = await fixture({
      "_bmad/config.toml": '[core]\noutput_folder = "outputs"',
      "_bmad/custom/config.user.toml": '[core]\nactive_initiative = "initiative-main"',
      "outputs/initiative-main/tickets/tickets.toml": '[[epic]]\nid = 9\nslug = "epic-demo"\ntitle = "Demo"',
      "outputs/initiative-main/tickets/epic-demo/epic-demo.md": "---\nstatus: in-progress\n---\n# Demo\n\n## Description\n\nExample objective.\n\n## Outcome\n\nDo work.",
      "outputs/initiative-main/tickets/epic-demo/tickets/tickets.toml": [
        '[[entry]]\nid = 1\ntype = "story"\ntitle = "New title"\nv6_key = "9-1-original-title"',
        '[[entry]]\nid = "2a"\ntype = "story"\ntitle = "Follow up"\nafter = [1]',
      ].join("\n"),
      "outputs/initiative-main/tickets/epic-demo/tickets/story-original-title-plan.md": '---\nticket: 1\nstatus: "built"\n---\n# Plan',
      "outputs/initiative-main/tickets/epic-demo/tickets/story-manual-follow-up.md": '---\nid: 3\nrefined: false\n---\n# Manual Follow-up',
    });
    const tree = await loadV7Tree(getV7Project(root));
    expect(tree?.epics[0].description).toBe("Example objective.");
    expect(getV7Story(tree, "9-1-original-title")).toMatchObject({ ref: "9.1", status: "built" });
    expect(getV7Story(tree, "9-3-manual-follow-up")?.status).toBe("draft");
    expect(v7StoryDependencies(tree)["9-2a-follow-up"]).toEqual(["9-1-original-title"]);
    const overview = await loadSprintOverview([
      { storyId: "9-1-original-title", skill: "bmad-code-review", status: "completed", startedAt: "2026-12-11" },
    ], tree);
    expect(overview.storiesByStatus).toMatchObject({ review: 1, backlog: 2, done: 0 });
    expect(overview.stories[0].steps["bmad-code-review"]).toBe("completed");
  });

  it("recognizes a lone committed initiative without the personal configuration", async () => {
    const root = await fixture({
      "_bmad/method/scripts/tickets.py": "",
      "_bmad-output/initiative-demo/tickets/tickets.toml": "",
    });
    expect(getV7Project(root)?.initiative).toBe(path.join(root, "_bmad-output", "initiative-demo"));
  });

  it("keeps the legacy workflow for an unmigrated v6 checkout", async () => {
    const root = await fixture({
      "_bmad/_config/manifest.yaml": "installation:\n  version: 6.10.0",
      ".agents/skills/bmod-method/bmod.toml": 'version = "7.2.1"',
    });
    expect(getV7Project(root)).toBeNull();
    expect(summarizeSprint("epic-1: in-progress\n  1-1-example: review", []).stories[0].status).toBe("review");
  });

  it("routes existing controls to the corresponding v7 skills", () => {
    expect(v7Workflow("bmad-create-story").skill).toBe("bmad-agent-po");
    expect(v7Workflow("bmad-dev-story").skill).toBe("bmad-build");
    expect(v7Workflow("bmad-code-review").skill).toBe("bmad-code-review");
    expect(v7Workflow("bmad-create-prd").skill).toBe("bmad-agent-pm");
  });
});
