import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { AgentAction, NodeEntity } from "@canvas-learn/shared";
import { createApp } from "../src/app.js";
import { normalizeAgentActions } from "../src/pipeline/agent.js";
import { FsrsScheduler } from "../src/review/fsrs.js";

function makeNode(canvasId: string, title: string): NodeEntity {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    canvas_id: canvasId,
    parent_id: null,
    branch_origin: "thread",
    status: "complete",
    title,
    question: `What is ${title}?`,
    answer_text: `${title} is a real concept with a complete explanation.`,
    key_terms: [title.toLowerCase()],
    suggested_followups: [],
    tags: [],
    visual: null,
    position: { x: 0, y: 0 },
    width: 420,
    collapsed: false,
    saved_to_library: false,
    model_used: "",
    web_search_used: false,
    context_summary: "",
    mode: "",
    sources: [],
    provenance: null,
    gaps: [],
    material_id: null,
    sections: [],
    note: "",
    important: false,
    review_state: new FsrsScheduler().initial(),
    created_at: now,
    updated_at: now,
  };
}

function action(type: AgentAction["type"], node: NodeEntity): AgentAction {
  return {
    id: crypto.randomUUID(),
    type,
    title: type === "make_cards" ? "Make a card" : "Save to library",
    reason: "test",
    node_id: node.id,
    node_title: node.title,
  };
}

describe("agent planner validation", () => {
  const nodes = [{ id: "11111111-1111-4111-8111-111111111111", title: "Diodes" }];

  it("drops unknown ids, unsupported types and duplicate pairs", () => {
    const plan = normalizeAgentActions(
      {
        actions: [
          { type: "make_cards", node_id: nodes[0]!.id },
          { type: "make_cards", node_id: nodes[0]!.id },
          { type: "delete_everything", node_id: nodes[0]!.id },
          { type: "make_cards", node_id: "22222222-2222-4222-8222-222222222222" },
        ],
      },
      nodes,
      "Make a card",
    );
    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]!.type).toBe("make_cards");
  });

  it("explains an empty plan instead of inventing an action", () => {
    const plan = normalizeAgentActions({ actions: [{ type: "save_to_library", node_id: "not-a-real-id" }] }, nodes, "save something");
    expect(plan.actions).toEqual([]);
    expect(plan.note.length).toBeGreaterThan(10);
  });
});

describe("agent execution and undo (real DB)", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;
  let node: NodeEntity;
  let otherCanvas: string;
  let otherNode: NodeEntity;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-agent-"));
    created = createApp(path.join(dir, "app.db"));
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;
    const mk = async () =>
      ((await (await fetch(`${base}/api/canvases`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json()) as { id: string }).id;
    canvasId = await mk();
    otherCanvas = await mk();
    node = makeNode(canvasId, "Diodes");
    created.repos.nodeRepo.insert(node);
    otherNode = makeNode(otherCanvas, "Beta Secret");
    created.repos.nodeRepo.insert(otherNode);
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows may hold the WAL briefly */
    }
  });

  it("creates cards and library entries, logs them, and undo removes exactly those rows", async () => {
    const actions = [action("make_cards", node), action("save_to_library", node)];
    const exec = await fetch(`${base}/api/canvases/${canvasId}/agent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request: "make a card and save it", actions }),
    });
    expect(exec.status).toBe(200);
    const { entry } = (await exec.json()) as { entry: { id: string; results: { status: string; created_ids: string[]; type: string }[] } };
    expect(entry.results.map((r) => r.status)).toEqual(["done", "done"]);
    expect(created.repos.cardRepo.countAll(canvasId)).toBe(1);
    expect(created.repos.libraryRepo.list(canvasId)).toHaveLength(1);

    const log = (await (await fetch(`${base}/api/canvases/${canvasId}/agent/log`)).json()) as { entries: { id: string; undone_at: number | null }[] };
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0]!.undone_at).toBeNull();

    const undo = await fetch(`${base}/api/canvases/${canvasId}/agent/undo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entry_id: entry.id }),
    });
    expect(undo.status).toBe(200);
    expect(created.repos.cardRepo.countAll(canvasId)).toBe(0);
    expect(created.repos.libraryRepo.list(canvasId)).toHaveLength(0);

    const again = await fetch(`${base}/api/canvases/${canvasId}/agent/undo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entry_id: entry.id }),
    });
    expect(again.status).toBe(400);
  });

  it("refuses a node from another workspace without writing anything", async () => {
    const exec = await fetch(`${base}/api/canvases/${canvasId}/agent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request: "cross workspace", actions: [action("make_cards", otherNode)] }),
    });
    expect(exec.status).toBe(400);
    expect(created.repos.cardRepo.countAll(canvasId)).toBe(0);
    expect(created.repos.cardRepo.countAll(otherCanvas)).toBe(0);
  });

  it("never exposes another workspace's log", async () => {
    const log = (await (await fetch(`${base}/api/canvases/${otherCanvas}/agent/log`)).json()) as { entries: unknown[] };
    expect(log.entries).toEqual([]);
  });
});
