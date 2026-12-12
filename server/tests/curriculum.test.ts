import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import type { CoursePlan, LessonRationale } from "@canvas-learn/shared";

const dirs: string[] = [];

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-curriculum-"));
  dirs.push(dir);
  const app = createApp(path.join(dir, "app.db"), {
    embedder: { model: "off", available: async () => false, embed: async () => [] },
  });
  const server = app.app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  const mkCanvas = async (title: string) =>
    ((await (
      await fetch(`${base}/api/canvases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      })
    ).json()) as { id: string }).id;

  const canvas = await mkCanvas("Cell biology");
  const other = await mkCanvas("Other workspace");

  const materialId = crypto.randomUUID();
  app.repos.materialRepo.insert({
    id: materialId,
    kind: "pdf",
    title: "Biology handout",
    content: "The Calvin cycle fixes carbon dioxide into sugar.",
    char_count: 49,
    canvas_id: canvas,
    summary: "",
    key_points: [],
    concepts: [],
    pages: [{ page: 2, start: 0, end: 49 }],
    time_map: [],
    indexed_at: null,
    chunk_count: 0,
    created_at: Date.now(),
  });

  const plan: CoursePlan = {
    title: "Photosynthesis",
    goal: "Explain how light becomes sugar",
    modules: [
      {
        title: "Light",
        lessons: [
          { title: "Capturing light", objective: "Say what chlorophyll absorbs", est_minutes: 3 },
          { title: "The Calvin cycle", objective: "Explain carbon fixation", est_minutes: 4 },
        ],
      },
      {
        title: "Putting it together",
        lessons: [{ title: "Whole plant", objective: "Connect the two stages", est_minutes: 5 }],
      },
    ],
  };
  const course = app.repos.courseRepo.create(canvas, crypto.randomUUID(), plan, materialId);
  const [first, second, third] = course.modules.flatMap((m) => m.lessons);
  const citation = {
    material_id: materialId,
    material_title: "Biology handout",
    chunk_id: null,
    quote: "The Calvin cycle fixes carbon dioxide into sugar.",
    start_char: 0,
    end_char: 47,
    page: 2,
    at_ms: null,
    label: "page 2",
  };
  app.repos.courseRepo.setStatus(canvas, course.id, "active");
  app.repos.courseRepo.setLesson(canvas, second!.id, {
    status: "ready",
    content: {
      blocks: [
        { type: "heading", text: "The Calvin cycle" },
        { type: "prose", text: "The Calvin cycle fixes carbon dioxide into sugar." },
      ],
      citations: [{ block_index: 1, citation }],
    },
  });
  app.repos.courseRepo.setLesson(canvas, third!.id, {
    status: "ready",
    content: { blocks: [{ type: "prose", text: "A whole plant balances both stages." }], citations: [] },
  });
  app.repos.courseRepo.markProgress(canvas, first!.id, "complete");

  const rationale = async (lessonId: string, canvasId = canvas) =>
    fetch(`${base}/api/lessons/${lessonId}/rationale?canvas_id=${canvasId}`);

  return {
    app,
    base,
    canvas,
    other,
    course,
    first: first!,
    second: second!,
    third: third!,
    rationale,
    close: async () => {
      await new Promise<void>((r) => server.close(() => r()));
      app.close();
    },
  };
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("lesson rationale", () => {
  it("explains the first lesson from the plan and what it unlocks", async () => {
    const s = await setup();
    try {
      const r = (await (await s.rationale(s.first.id)).json()) as LessonRationale;
      expect(r.position).toBe(1);
      expect(r.total_lessons).toBe(3);
      expect(r.prerequisites).toEqual([]);
      expect(r.why.some((w) => w.includes("starts"))).toBe(true);
      expect(r.unlocks[0]?.id).toBe(s.second.id);
      expect(r.unsourced).toBe(true);
    } finally {
      await s.close();
    }
  });

  it("names the previous lesson, its completion and the real source page", async () => {
    const s = await setup();
    try {
      const r = (await (await s.rationale(s.second.id)).json()) as LessonRationale;
      expect(r.prerequisites[0]?.id).toBe(s.first.id);
      expect(r.prerequisites[0]?.complete).toBe(true);
      expect(r.unlocks[0]?.id).toBe(s.third.id);
      expect(r.evidence[0]?.pages).toEqual([2]);
      expect(r.evidence[0]?.blocks).toBe(1);
      expect(r.why.some((w) => w.includes("page 2"))).toBe(true);
      expect(r.unsourced).toBe(false);
    } finally {
      await s.close();
    }
  });

  it("marks a lesson with no citation as unsourced instead of implying evidence", async () => {
    const s = await setup();
    try {
      const r = (await (await s.rationale(s.third.id)).json()) as LessonRationale;
      expect(r.unsourced).toBe(true);
      expect(r.evidence).toEqual([]);
      expect(r.why.some((w) => w.includes("quotes"))).toBe(false);
      expect(r.unlocks).toEqual([]);
    } finally {
      await s.close();
    }
  });

  it("never exposes a lesson from another workspace", async () => {
    const s = await setup();
    try {
      const res = await s.rationale(s.second.id, s.other);
      expect(res.status).toBe(404);
    } finally {
      await s.close();
    }
  });
});
