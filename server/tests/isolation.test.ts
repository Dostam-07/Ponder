import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { FsrsScheduler } from "../src/review/fsrs.js";
import type { KnowledgeCard, LibraryItem, NodeEntity, SourceMaterial } from "@canvas-learn/shared";
import { sql } from "drizzle-orm";

/**
 * Workspace isolation contract (P0.1).
 *
 * Two fully-populated workspaces. Every assertion below must hold for the life
 * of the product: A can never read, infer from, or write B's data — and vice
 * versa. Export and an explicit all-workspaces search are the only exceptions,
 * and both are asserted at the end.
 */

function makeNode(canvasId: string, title: string, over: Partial<NodeEntity> = {}): NodeEntity {
  return {
    id: crypto.randomUUID(),
    canvas_id: canvasId,
    parent_id: null,
    branch_origin: "thread",
    status: "complete",
    title,
    question: `What is ${title}?`,
    answer_text: `${title} is a concept that belongs to this workspace only.`,
    key_terms: [title],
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
    created_at: Date.now(),
    updated_at: Date.now(),
    ...over,
  };
}

describe("workspace isolation (two real workspaces)", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let app: ReturnType<typeof createApp>;
  let A: string;
  let B: string;
  let aNode: NodeEntity;
  let bNode: NodeEntity;
  let aMaterial: SourceMaterial;
  let bMaterial: SourceMaterial;
  let bCard: KnowledgeCard;
  /** Prompts the routes sent to the model — proves what context was allowed. */
  const prompts: string[] = [];

  async function postJson(url: string, body: unknown) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  }

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-isolation-"));
    app = createApp(path.join(dir, "app.db"));
    await new Promise<void>((resolve, reject) => {
      const srv = app.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;

    // Stub the LLM: record the prompt, answer with a valid exam question set.
    Object.assign(app.router, {
      generateJsonWithRetry: async (_speed: string, opts: { prompt: string }) => {
        prompts.push(opts.prompt);
        return {
          exercises: [
            {
              type: "multiple_choice",
              question: "Which statement is true?",
              options: ["A", "B", "C"],
              correct_index: 0,
              explanation: "A is correct.",
            },
          ],
        };
      },
    });

    const mkCanvas = async (title: string) =>
      ((await (await postJson(`${base}/api/canvases`, { title })).json()) as { id: string }).id;
    A = await mkCanvas("Workspace A");
    B = await mkCanvas("Workspace B");

    aNode = makeNode(A, "Alpha Concept");
    bNode = makeNode(B, "Beta Secret");
    // Both are due now, so the review endpoint has something to (not) leak.
    aNode.review_state = { ...aNode.review_state, due_at: Date.now() - 60_000 };
    bNode.review_state = { ...bNode.review_state, due_at: Date.now() - 60_000 };
    app.repos.nodeRepo.insert(aNode);
    app.repos.nodeRepo.insert(bNode);
    // A child inside B, used to prove cross-workspace parent_ids are rejected.
    app.repos.nodeRepo.insert(makeNode(B, "Beta Child", { parent_id: bNode.id }));
    app.repos.nodeRepo.insert(makeNode(A, "Alpha Child", { parent_id: aNode.id }));

    const now = Date.now();
    aMaterial = {
      id: crypto.randomUUID(),
      kind: "text",
      title: "Alpha Source",
      content: "alpha-only content",
      char_count: 18,
      canvas_id: A,
      summary: "",
      key_points: [],
      concepts: [],
      pages: [],
      time_map: [],
      indexed_at: null,
      chunk_count: 0,
      created_at: now,
    };
    bMaterial = { ...aMaterial, id: crypto.randomUUID(), title: "Beta Source", content: "beta-only content", canvas_id: B };
    app.repos.materialRepo.insert(aMaterial);
    app.repos.materialRepo.insert(bMaterial);

    const cardBase = {
      node_id: null,
      concept: "Shared Name",
      explanation: "x",
      example: "",
      source: "test",
      notes: "",
      due_at: now - 1000,
      times_reviewed: 0,
      last_reviewed_at: null,
      created_at: now,
    };
    app.repos.cardRepo.insert({ ...cardBase, id: crypto.randomUUID(), canvas_id: A });
    bCard = { ...cardBase, id: crypto.randomUUID(), canvas_id: B, concept: "Beta Card Concept" };
    app.repos.cardRepo.insert(bCard);

    app.repos.practiceRepo.insert({
      id: crypto.randomUUID(),
      node_id: bNode.id,
      canvas_id: B,
      exercise: {
        type: "multiple_choice",
        question: "q",
        options: ["a", "b", "c"],
        correct_index: 0,
        explanation: "e",
      },
      response: 1,
      correct: false,
      graded: { correct: false, partial: false, feedback: "", concept: "Beta Weak Concept" },
      created_at: now,
    });

    const libraryBase = {
      node_id: aNode.id,
      title: "Alpha saved",
      question: "q",
      answer_text: "a",
      visual_type: null,
      visual_spec: null,
      tags: [],
      saved_at: now,
    };
    app.repos.libraryRepo.insert({ ...libraryBase, id: crypto.randomUUID(), canvas_id: A });
    app.repos.libraryRepo.insert({ ...libraryBase, id: crypto.randomUUID(), canvas_id: B, title: "Beta saved" });

    const rs = new FsrsScheduler().initial();
    app.repos.conceptMasteryRepo.upsert({
      canvas_id: A,
      concept: "shared name",
      review_state: { ...rs, due_at: now - 1000 },
      created_at: now,
      updated_at: now,
    });
    app.repos.conceptMasteryRepo.upsert({
      canvas_id: B,
      concept: "shared name",
      review_state: { ...rs, due_at: now + 30 * 86400000 },
      created_at: now,
      updated_at: now,
    });
    app.repos.conceptMasteryRepo.upsert({
      canvas_id: B,
      concept: "beta only",
      review_state: { ...rs, due_at: now - 1000 },
      created_at: now,
      updated_at: now,
    });
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    app.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may hold the WAL briefly
    }
  });

  it("graph loading never returns another workspace's nodes", async () => {
    const g = (await (await fetch(`${base}/api/canvases/${A}/graph`)).json()) as { nodes: NodeEntity[]; links: unknown[] };
    expect(g.nodes.map((n) => n.id)).toContain(aNode.id);
    expect(g.nodes.map((n) => n.id)).not.toContain(bNode.id);
    expect(g.nodes.every((n) => n.canvas_id === A)).toBe(true);
  });

  it("knowledge graph is scoped and requires a workspace", async () => {
    const missing = await fetch(`${base}/api/knowledge-graph`);
    expect(missing.status).toBe(400);
    const g = (await (await fetch(`${base}/api/knowledge-graph?canvas_id=${A}`)).json()) as {
      concepts: { label: string; canvas_id: string }[];
    };
    expect(g.concepts.length).toBeGreaterThan(0);
    expect(g.concepts.every((c) => c.canvas_id === A)).toBe(true);
    expect(JSON.stringify(g)).not.toContain("Beta Secret");
  });

  it("the scoped concept graph never crosses a workspace boundary", async () => {
    const res = await fetch(`${base}/api/canvases/${A}/concept-graph`);
    expect(res.status).toBe(200);
    const g = (await res.json()) as { canvas_id: string; concepts: { label: string; evidence: unknown[] }[]; edges: unknown[] };
    expect(g.canvas_id).toBe(A);
    expect(g.concepts.length).toBeGreaterThan(0);
    expect(g.concepts.every((c) => c.evidence.length > 0)).toBe(true);
    expect(JSON.stringify(g)).not.toContain("Beta Secret");
    const unknown = await fetch(`${base}/api/canvases/00000000-0000-4000-8000-000000000099/concept-graph`);
    expect(unknown.status).toBe(404);
  });

  it("concept graph filters reject another workspace's course", async () => {
    const res = await fetch(`${base}/api/canvases/${A}/concept-graph?course_id=${B}`);
    expect(res.status).toBe(404);
  });

  it("connections require a workspace and only see that workspace's answers", async () => {
    expect((await fetch(`${base}/api/connections`)).status).toBe(400);
    prompts.length = 0;
    await fetch(`${base}/api/connections?canvas_id=${A}`);
    expect(prompts.length).toBe(1);
    expect(prompts[0]).toContain("Alpha");
    expect(prompts[0]).not.toContain("Beta Secret");
  });

  it("library, cards, due cards and materials are per workspace", async () => {
    const libA = (await (await fetch(`${base}/api/library?canvas_id=${A}`)).json()) as LibraryItem[];
    expect(libA.map((i) => i.title)).toEqual(["Alpha saved"]);
    const libB = (await (await fetch(`${base}/api/library?canvas_id=${B}`)).json()) as LibraryItem[];
    expect(libB.map((i) => i.title)).toEqual(["Beta saved"]);

    const cardsA = (await (await fetch(`${base}/api/cards?canvas_id=${A}`)).json()) as KnowledgeCard[];
    expect(cardsA.every((c) => c.canvas_id === A)).toBe(true);
    expect(cardsA.map((c) => c.id)).not.toContain(bCard.id);

    const dueA = (await (await fetch(`${base}/api/cards/due?canvas_id=${A}`)).json()) as KnowledgeCard[];
    expect(dueA.map((c) => c.id)).not.toContain(bCard.id);

    const matsA = (await (await fetch(`${base}/api/materials?canvas_id=${A}`)).json()) as { id: string }[];
    expect(matsA.map((m) => m.id)).toEqual([aMaterial.id]);
  });

  it("a material can only be read, summarized or deleted from its own workspace", async () => {
    const read = await fetch(`${base}/api/materials/${bMaterial.id}?canvas_id=${A}`);
    expect(read.status).toBe(404);
    const summary = await postJson(`${base}/api/materials/${bMaterial.id}/summary?canvas_id=${A}`, {});
    expect(summary.status).toBe(404);
    const del = await fetch(`${base}/api/materials/${bMaterial.id}?canvas_id=${A}`, { method: "DELETE" });
    expect(del.status).toBe(404);
    expect(app.repos.materialRepo.get(bMaterial.id)?.title).toBe("Beta Source");
    // the owning workspace still reads it
    expect((await fetch(`${base}/api/materials/${bMaterial.id}?canvas_id=${B}`)).status).toBe(200);
  });

  it("rejects a parent node, regenerate target or source from another workspace", async () => {
    const nodeParent = await postJson(`${base}/api/canvases/${A}/nodes`, {
      branch_origin: "thread",
      question: "q",
      position: { x: 0, y: 0 },
      parent_id: bNode.id,
    });
    expect(nodeParent.status).toBe(400);

    const askParent = await postJson(`${base}/api/nodes/ask`, {
      canvas_id: A,
      parent_id: bNode.id,
      branch_origin: "thread",
      question: "q",
      position: { x: 0, y: 0 },
      model_speed: "fast",
      web_search: false,
    });
    expect(askParent.status).toBe(400);

    const askMaterial = await postJson(`${base}/api/nodes/ask`, {
      canvas_id: A,
      parent_id: null,
      branch_origin: "thread",
      question: "q",
      position: { x: 0, y: 0 },
      model_speed: "fast",
      web_search: false,
      material_id: bMaterial.id,
    });
    expect(askMaterial.status).toBe(400);

    const regen = await postJson(`${base}/api/nodes/ask`, {
      canvas_id: A,
      parent_id: null,
      branch_origin: "regenerate",
      regenerate_of: bNode.id,
      question: bNode.question,
      position: { x: 0, y: 0 },
      model_speed: "fast",
      web_search: false,
    });
    expect(regen.status).toBe(400);
  });

  it("rejects concept links that cross workspaces", async () => {
    const r = await postJson(`${base}/api/canvases/${A}/links`, { source: aNode.id, target: bNode.id });
    expect(r.status).toBe(404);
  });

  it("practice attempts are attributed to the node's workspace and reject a mismatched canvas", async () => {
    const exercise = {
      type: "multiple_choice",
      question: "q",
      options: ["a", "b", "c"],
      correct_index: 0,
      explanation: "e",
    };
    const mismatch = await postJson(`${base}/api/practice/answer`, {
      exercise,
      response: 0,
      node_id: bNode.id,
      canvas_id: A,
    });
    expect(mismatch.status).toBe(400);

    const ok = await postJson(`${base}/api/practice/answer`, { exercise, response: 0, node_id: bNode.id });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { canvas_id: string };
    expect(body.canvas_id).toBe(B);

    const weakA = (await (await fetch(`${base}/api/practice/weak?canvas_id=${A}`)).json()) as { concept: string }[];
    expect(weakA.map((w) => w.concept)).not.toContain("Beta Weak Concept");
    const weakB = (await (await fetch(`${base}/api/practice/weak?canvas_id=${B}`)).json()) as { concept: string }[];
    expect(weakB.map((w) => w.concept)).toContain("Beta Weak Concept");
  });

  it("exams need a workspace and only ever see that workspace's topics", async () => {
    expect((await postJson(`${base}/api/exam/generate`, { count: 3 })).status).toBe(400);
    prompts.length = 0;
    const r = await postJson(`${base}/api/exam/generate`, { count: 3, canvas_id: A });
    expect(r.status).toBe(200);
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.join("\n")).toContain("Alpha");
    expect(prompts.join("\n")).not.toContain("Beta Secret");
  });

  it("exam grades write mastery only inside the submitted workspace", async () => {
    const r = await postJson(`${base}/api/exam/submit`, {
      canvas_id: B,
      answers: [{ topic: "Alpha Concept", correct: false }],
    });
    expect(r.status).toBe(200);
    expect(app.repos.conceptMasteryRepo.get(B, "alpha concept")).toBeDefined();
    expect(app.repos.conceptMasteryRepo.get(A, "alpha concept")).toBeUndefined();
  });

  it("review queues and due concepts are per workspace", async () => {
    const dueA = (await (await fetch(`${base}/api/review/due?canvas_id=${A}`)).json()) as NodeEntity[];
    expect(dueA.map((n) => n.id)).not.toContain(bNode.id);
    expect(dueA.every((n) => n.canvas_id === A)).toBe(true);

    const conceptsA = (await (await fetch(`${base}/api/review/concepts?canvas_id=${A}`)).json()) as {
      concepts: { concept: string }[];
    };
    expect(conceptsA.concepts.map((c) => c.concept)).toEqual(["shared name"]);
    const conceptsB = (await (await fetch(`${base}/api/review/concepts?canvas_id=${B}`)).json()) as {
      concepts: { concept: string }[];
    };
    // B's queue contains only B's due concepts; A's concept is not due here, and
    // B's future-dated "shared name" row is not surfaced by A's queue either.
    expect(conceptsB.concepts.map((c) => c.concept)).toContain("beta only");
    expect(conceptsB.concepts.map((c) => c.concept)).not.toContain("shared name");
  });

  it("the same concept name in two workspaces has independent FSRS state", () => {
    const a = app.repos.conceptMasteryRepo.get(A, "shared name")!;
    const b = app.repos.conceptMasteryRepo.get(B, "shared name")!;
    expect(a.review_state.due_at).not.toBe(b.review_state.due_at);
  });

  it("saving a library item stays inside its workspace", async () => {
    const patch = await fetch(`${base}/api/nodes/${aNode.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ saved_to_library: true }),
    });
    expect(patch.status).toBe(200);
    const libB = (await (await fetch(`${base}/api/library?canvas_id=${B}`)).json()) as LibraryItem[];
    expect(libB.every((i) => i.canvas_id === B)).toBe(true);
  });

  it("evidence boards are per workspace and reject malformed entries", async () => {
    const entries = [{ id: "e1", kind: "claim", text: "Only visible in A" }];
    const put = await fetch(`${base}/api/canvases/${A}/board`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries }),
    });
    expect(put.status).toBe(200);
    const a = (await (await fetch(`${base}/api/canvases/${A}/board`)).json()) as { entries: { text: string }[] };
    expect(a.entries.map((e) => e.text)).toEqual(["Only visible in A"]);
    const b = (await (await fetch(`${base}/api/canvases/${B}/board`)).json()) as { entries: unknown[] };
    expect(b.entries).toEqual([]);

    const bad = await fetch(`${base}/api/canvases/${A}/board`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries: [{ id: "x", kind: "not-a-kind", text: "t" }] }),
    });
    expect(bad.status).toBe(400);
  });

  it("search is scoped when asked, and only the explicit call spans workspaces", async () => {
    const scoped = (await (await fetch(`${base}/api/search?q=Secret&canvas_id=${A}`)).json()) as { results: unknown[] };
    expect(scoped.results).toHaveLength(0);
    const scopedB = (await (await fetch(`${base}/api/search?q=Secret&canvas_id=${B}`)).json()) as { results: { canvas_id: string }[] };
    expect(scopedB.results.length).toBeGreaterThan(0);
    expect(scopedB.results.every((r) => r.canvas_id === B)).toBe(true);
    const all = (await (await fetch(`${base}/api/search?q=Secret`)).json()) as { results: unknown[] };
    expect(all.results.length).toBeGreaterThan(0);
  });

  it("export is the one deliberate multi-workspace read", async () => {
    const dump = (await (await fetch(`${base}/api/export`)).json()) as {
      version: number;
      canvases: { canvas: { id: string } }[];
      boards: { canvas_id: string; entries: unknown[] }[];
    };
    const ids = dump.canvases.map((c) => c.canvas.id);
    expect(ids).toContain(A);
    expect(ids).toContain(B);
    expect(dump.version).toBe(3);
    expect(dump.boards.find((b) => b.canvas_id === A)?.entries).toHaveLength(1);
  });

  it("deleting one workspace leaves the other untouched", async () => {
    expect((await fetch(`${base}/api/canvases/${A}`, { method: "DELETE" })).status).toBe(204);
    const gB = (await (await fetch(`${base}/api/canvases/${B}/graph`)).json()) as { nodes: NodeEntity[] };
    expect(gB.nodes.map((n) => n.id)).toContain(bNode.id);
    expect(app.repos.materialRepo.get(bMaterial.id)?.title).toBe("Beta Source");
    expect(app.repos.cardRepo.get(bCard.id)).toBeDefined();
    const mastery = app.repos.conceptMasteryRepo.all(B);
    expect(mastery.map((m) => m.concept)).toContain("beta only");
  });
});

describe("scoped-learning migration shape", () => {
  it("creates the workspace-scoped schema on a fresh database", async () => {
    const { createDb } = await import("../src/db/client.js");
    const { runMigrations } = await import("../src/db/migrate.js");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-schema-"));
    const { sqlite, db, close } = createDb(path.join(dir, "s.db"));
    runMigrations(sqlite);

    const cardCols = sqlite.prepare("PRAGMA table_info(knowledge_cards)").all() as { name: string; notnull: number }[];
    expect(cardCols.find((c) => c.name === "canvas_id")!.notnull).toBe(1);
    const materialCols = sqlite.prepare("PRAGMA table_info(source_materials)").all() as { name: string; notnull: number }[];
    expect(materialCols.find((c) => c.name === "canvas_id")!.notnull).toBe(1);
    const attemptCols = sqlite.prepare("PRAGMA table_info(practice_attempts)").all() as { name: string; notnull: number }[];
    expect(attemptCols.find((c) => c.name === "canvas_id")!.notnull).toBe(1);

    const pk = sqlite.prepare("PRAGMA table_info(concept_mastery)").all() as { name: string; pk: number }[];
    expect(pk.filter((c) => c.pk > 0).map((c) => c.name).sort()).toEqual(["canvas_id", "concept"]);

    // two workspaces may hold the same concept name; the same pair is unique
    const now = Date.now();
    for (const id of ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]) {
      db.run(sql`INSERT INTO canvases (id, title, created_at, updated_at) VALUES (${id}, 'w', ${now}, ${now})`);
      db.run(
        sql`INSERT INTO concept_mastery (canvas_id, concept, review_state, due_at, times_reviewed, created_at, updated_at)
            VALUES (${id}, 'same concept', '{}', ${now}, 0, ${now}, ${now})`,
      );
    }
    expect(() =>
      db.run(
        sql`INSERT INTO concept_mastery (canvas_id, concept, review_state, due_at, times_reviewed, created_at, updated_at)
            VALUES ('11111111-1111-4111-8111-111111111111', 'same concept', '{}', ${now}, 0, ${now}, ${now})`,
      ),
    ).toThrow();

    // a card cannot exist outside a workspace
    expect(() =>
      db.run(
        sql`INSERT INTO knowledge_cards (id, node_id, canvas_id, concept, due_at, created_at)
            VALUES ('card-1', NULL, NULL, 'c', ${now}, ${now})`,
      ),
    ).toThrow();

    // idempotent: a second run leaves the scoped schema intact
    runMigrations(sqlite);
    close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
