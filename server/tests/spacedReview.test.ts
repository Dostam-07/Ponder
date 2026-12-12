import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { FsrsScheduler } from "../src/review/fsrs.js";
import type { NodeEntity } from "@canvas-learn/shared";

function makeNode(canvasId: string, now: number, over: Partial<NodeEntity> = {}): NodeEntity {
  return {
    id: crypto.randomUUID(),
    canvas_id: canvasId,
    parent_id: null,
    branch_origin: "thread",
    status: "complete",
    title: "Transistors",
    question: "What is a transistor?",
    answer_text: "A transistor is a semiconductor switch that controls current flow.",
    key_terms: ["transistor"],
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
    ...over,
  };
}

describe("spaced-review integration (createApp + stubbed LLM)", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  /** Every exam and mastery assertion below is scoped to this one workspace. */
  let examCanvasId: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-spaced-"));
    created = createApp(path.join(dir, "app.db"));
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;
    const c = await fetch(`${base}/api/canvases`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    examCanvasId = ((await c.json()) as { id: string }).id;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    created.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may hold the WAL briefly
    }
  });

  async function submit(answers: { topic: string; correct: boolean }[]) {
    const r = await fetch(`${base}/api/exam/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canvas_id: examCanvasId, answers }),
    });
    expect(r.status).toBe(200);
    return r.json();
  }

  it("tracks each exam topic with canonicalized, accumulating FSRS state", async () => {
    await submit([
      { topic: "Transistor", correct: false }, // miss → again
      { topic: "  Diode  ", correct: true }, // hit → good (whitespace must not break the key)
    ]);
    const repo = created.repos.conceptMasteryRepo;
    // canonicalized: "  Diode  " and "diode" are the same concept
    expect(repo.get(examCanvasId, "diode")).toBeDefined();
    expect(repo.get(examCanvasId, "  Diode  ")).toBeUndefined();
    expect(repo.get(examCanvasId, "diode")!.review_state.times_reviewed).toBe(1);
    expect(repo.get(examCanvasId, "transistor")!.review_state.times_reviewed).toBe(1);
  });

  it("repeated hits push a concept further out; repeated misses keep it near (weak resurfaces first)", async () => {
    const repo = created.repos.conceptMasteryRepo;
    const strongDue1 = repo.get(examCanvasId, "diode")!.review_state.due_at;
    const weakDue1 = repo.get(examCanvasId, "transistor")!.review_state.due_at;

    // Second exam: same pattern — hit Diode, miss Transistor.
    await submit([
      { topic: "Diode", correct: true },
      { topic: "Transistor", correct: false },
    ]);

    const strongDue2 = repo.get(examCanvasId, "diode")!.review_state.due_at;
    const weakDue2 = repo.get(examCanvasId, "transistor")!.review_state.due_at;

    expect(repo.get(examCanvasId, "diode")!.review_state.times_reviewed).toBe(2);
    expect(repo.get(examCanvasId, "transistor")!.review_state.times_reviewed).toBe(2);
    // success stretches the interval (spaced-out), a miss does not
    expect(strongDue2).toBeGreaterThan(strongDue1);
    expect(weakDue2).toBeLessThanOrEqual(weakDue1 + 86400000);
    // the weak topic is due no later than the strong one → it resurfaces first
    expect(weakDue2).toBeLessThanOrEqual(strongDue2);
    expect(weakDue1).toBeLessThanOrEqual(strongDue1);
  });

  it("pipes a weak recall grade into the node's FSRS scheduler", async () => {
    // Stub the LLM grader: the learner's explanation is shaky.
    Object.assign(created.router, {
      generateJsonWithRetry: async () => ({ understanding: "weak", missing: ["gate voltage"], misconception: "thinks it's on/off only", feedback: "You mixed up the roles." }),
    });
    const c = await fetch(`${base}/api/canvases`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const canvas = (await c.json()) as { id: string };
    const node = makeNode(canvas.id, Date.now());
    created.repos.nodeRepo.insert(node);
    const before = node.review_state.times_reviewed;

    const r = await fetch(`${base}/api/recall`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: node.id, explanation: "It's like a switch." }),
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { understanding: string; review_state: { times_reviewed: number; due_at: number } };
    expect(body.understanding).toBe("weak");
    const after = created.repos.nodeRepo.get(node.id)!.review_state;
    expect(after.times_reviewed).toBe(before + 1);
    expect(body.review_state).toEqual(after);
    // a weak recall schedules the node to resurface (due within ~a day, not pushed far out)
    expect(after.due_at - Date.now()).toBeLessThan(2 * 86400000);
  });

  it("builds a spoken recall plan and writes scoped mastery for every key term", async () => {
    const node = makeNode(examCanvasId, Date.now(), { title: "Diodes", key_terms: ["diode", "junction"] });
    created.repos.nodeRepo.insert(node);

    const planRes = await fetch(`${base}/api/canvases/${examCanvasId}/recall-session`, { method: "POST" });
    expect(planRes.status).toBe(200);
    const plan = (await planRes.json()) as { rounds: { node_id: string; prompt: string }[]; total: number };
    expect(plan.rounds.some((r) => r.node_id === node.id)).toBe(true);
    expect(plan.rounds[0]!.prompt).toContain("from memory");

    Object.assign(created.router, {
      generateJsonWithRetry: async () => ({ understanding: "strong", missing: [], misconception: "", feedback: "Clear and complete." }),
    });
    const r = await fetch(`${base}/api/recall`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: node.id, explanation: "A diode lets current flow one way." }),
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { understanding: string; mastery_updated: number };
    expect(body.understanding).toBe("strong");
    expect(body.mastery_updated).toBe(2);
    expect(created.repos.conceptMasteryRepo.get(examCanvasId, "diode")!.review_state.times_reviewed).toBeGreaterThan(0);
    expect(created.repos.conceptMasteryRepo.get(examCanvasId, "junction")!.review_state.times_reviewed).toBe(1);
  });

  it("rejects a recall plan for a canvas that does not exist", async () => {
    const r = await fetch(`${base}/api/canvases/00000000-0000-4000-8000-000000000099/recall-session`, { method: "POST" });
    expect(r.status).toBe(404);
  });

  it("grades free-text exam answers server-side with partial credit and a rubric", async () => {
    Object.assign(created.router, {
      generateJsonWithRetry: async () => ({ correct: false, partial: true, feedback: "You named the effect but not the mechanism.", concept: "diode" }),
    });
    const r = await fetch(`${base}/api/exam/grade`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        canvas_id: examCanvasId,
        topic: "Diode behaviour",
        exercise: { type: "short_answer", question: "How does a diode behave?", answer: "It conducts one way and blocks the other.", explanation: "A junction allows one direction." },
        response: "It only lets current through one way.",
      }),
    });
    expect(r.status).toBe(200);
    const g = (await r.json()) as { correct: boolean; partial: boolean; score: number; feedback: string; concept: string; rubric: string };
    expect(g.correct).toBe(false);
    expect(g.partial).toBe(true);
    expect(g.score).toBeCloseTo(0.6, 5);
    expect(g.feedback).toContain("mechanism");
    expect(g.concept).toBe("diode");
    expect(g.rubric).toBe("It conducts one way and blocks the other.");
  });

  it("grades objective exam answers deterministically", async () => {
    const r = await fetch(`${base}/api/exam/grade`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        canvas_id: examCanvasId,
        topic: "Symbols",
        exercise: { type: "multiple_choice", question: "Which is a diode symbol?", options: ["A", "B"], correct_index: 1, explanation: "B." },
        response: 1,
      }),
    });
    const g = (await r.json()) as { correct: boolean; score: number };
    expect(g.correct).toBe(true);
    expect(g.score).toBe(1);
  });

  it("stores graded exam answers and exposes mastery analytics for one workspace", async () => {
    const c = await fetch(`${base}/api/canvases`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const canvas = (await c.json()) as { id: string };
    const submit = await fetch(`${base}/api/exam/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        canvas_id: canvas.id,
        answers: [
          { topic: "Ohm's law", correct: true, partial: false, score: 1, feedback: "Correct.", concept: "ohm's law", question: "State Ohm's law." },
          { topic: "Series circuits", correct: false, partial: true, score: 0.6, feedback: "Half right.", concept: "series circuits", question: "Compare currents." },
        ],
      }),
    });
    expect(submit.status).toBe(200);
    const history = (await (await fetch(`${base}/api/canvases/${canvas.id}/exam-results`)).json()) as { results: { concept: string; score: number }[] };
    expect(history.results).toHaveLength(2);
    expect(history.results.map((r) => r.concept).sort()).toEqual(["ohm's law", "series circuits"]);

    const analytics = (await (await fetch(`${base}/api/canvases/${canvas.id}/mastery-analytics`)).json()) as {
      totals: { attempts: number; correct: number; partial: number };
      objectives: { concept: string; accuracy: number }[];
      retention: { d7: { rate: number | null } };
      trend: unknown[];
      time_to_mastery: { eligible_concepts: number };
      completion: { lessons: number };
      media: { videos: number };
    };
    expect(analytics.totals).toEqual({ attempts: 2, correct: 1, partial: 1, accuracy: 0.5 });
    expect(analytics.objectives.find((o) => o.concept === "ohm's law")!.accuracy).toBe(1);
    expect(analytics.objectives.find((o) => o.concept === "series circuits")!.accuracy).toBe(0);
    expect(analytics.retention.d7.rate).toBeNull();
    expect(analytics.trend).toHaveLength(6);
    expect(analytics.time_to_mastery.eligible_concepts).toBe(1);
    expect(analytics.completion).toEqual({ courses: 0, lessons: 0, completed_lessons: 0, percent: 0 });
    expect(analytics.media.videos).toBe(0);
  });

  it("GET /api/review/concepts surfaces concepts whose review is due", async () => {
    // Simulate a topic that has come due (e.g. missed repeatedly, FSRS pulled it back).
    const repo = created.repos.conceptMasteryRepo;
    const past = Date.now() - 60_000;
    const rs = new FsrsScheduler().initial();
    repo.upsert({
      concept: "resurface-me",
      canvas_id: examCanvasId,
      review_state: { ...rs, due_at: past, times_reviewed: 4 },
      created_at: past,
      updated_at: past,
    });

    const r = await fetch(`${base}/api/review/concepts?canvas_id=${examCanvasId}`);
    expect(r.status).toBe(200);
    const body = (await r.json()) as { concepts: { concept: string; times_reviewed: number }[] };
    expect(Array.isArray(body.concepts)).toBe(true);
    const surfaced = body.concepts.find((c) => c.concept === "resurface-me");
    expect(surfaced).toBeDefined();
    expect(surfaced!.times_reviewed).toBe(4);
    // a not-yet-due concept (strong "diode", pushed days out) should not surface
    expect(body.concepts.map((c) => c.concept)).not.toContain("diode");
  });
});
