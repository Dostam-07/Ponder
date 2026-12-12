import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { normalizeRemedial } from "../src/pipeline/remedial.js";
import type { CoursePlan, RetrievedChunk } from "@canvas-learn/shared";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const PASSAGE =
  "Chlorophyll inside the chloroplast absorbs red and blue light. Green wavelengths are reflected, which is why a leaf looks green.";

const chunk: RetrievedChunk = {
  chunk_id: crypto.randomUUID(),
  material_id: crypto.randomUUID(),
  material_title: "Biology handout",
  ord: 0,
  text: PASSAGE,
  score: 0.9,
  start_char: 0,
  end_char: PASSAGE.length,
  page: 1,
  at_ms: null,
};

describe("remedial explanation pipeline", () => {
  it("keeps valid blocks and cites the ones that match a passage", () => {
    const normalized = normalizeRemedial(
      {
        blocks: [
          { type: "heading", text: "Why leaves look green" },
          { type: "prose", text: "Chlorophyll absorbs red and blue light and reflects green wavelengths." },
          { type: "check", concept: "x", prompt: "?", answer: "!" },
        ],
      },
      [chunk],
    );
    expect(normalized?.blocks.map((b) => b.type)).toEqual(["heading", "prose"]);
    expect(normalized?.citations).toHaveLength(1);
    expect(normalized?.citations[0]?.citation.label).toBe("page 1");
  });

  it("refuses an explanation that cannot be traced or has no heading", () => {
    expect(normalizeRemedial({ blocks: [{ type: "heading", text: "Mountains" }, { type: "prose", text: "Tectonic plates push upward over eons." }] }, [chunk])).toBeNull();
    expect(normalizeRemedial({ blocks: [{ type: "prose", text: "Chlorophyll absorbs red light." }, { type: "callout", text: "Light matters." }] }, [chunk])).toBeNull();
    expect(normalizeRemedial({ blocks: [{ type: "heading", text: "Only one" }] }, [chunk])).toBeNull();
  });
});

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-remedial-"));
  dirs.push(dir);
  const app = createApp(path.join(dir, "app.db"), {
    embedder: { model: "off", available: async () => false, embed: async () => [] },
  });
  const server = app.app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const mk = async (title: string) =>
    ((await (
      await fetch(`${base}/api/canvases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      })
    ).json()) as { id: string }).id;
  const canvas = await mk("Biology");
  const other = await mk("Other");

  const plan: CoursePlan = {
    title: "Photosynthesis",
    goal: "Follow light",
    modules: [{ title: "Light", lessons: [{ title: "Capturing light", objective: "What chlorophyll absorbs", est_minutes: 3 }] }],
  };
  const course = app.repos.courseRepo.create(canvas, crypto.randomUUID(), plan, null);
  const lesson = course.modules[0]!.lessons[0]!;
  app.repos.courseRepo.setStatus(canvas, course.id, "active");
  app.repos.courseRepo.setLesson(canvas, lesson.id, {
    status: "ready",
    content: { blocks: [{ type: "prose", text: PASSAGE }], citations: [] },
  });

  const post = (body: unknown, canvasId = canvas) =>
    fetch(`${base}/api/canvases/${canvasId}/remedials`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const get = (lessonId: string, concept: string, canvasId = canvas) =>
    fetch(`${base}/api/canvases/${canvasId}/remedials?lesson_id=${lessonId}&concept=${encodeURIComponent(concept)}`);

  return { app, canvas, other, lesson, post, get, close: async () => {
    await new Promise<void>((r) => server.close(() => r()));
    app.close();
  } };
}

describe("remedial routes", () => {
  it("queues one job per concept and dedupes while it is running", async () => {
    const s = await setup();
    try {
      const first = await s.post({ lesson_id: s.lesson.id, concept: "chlorophyll" });
      expect(first.status).toBe(202);
      const body = (await first.json()) as { job: { kind: string; state: string; payload: { concept: string } } };
      expect(body.job.kind).toBe("write_remedial");
      expect(body.job.state).toBe("queued");
      expect(body.job.payload.concept).toBe("chlorophyll");

      const second = await s.post({ lesson_id: s.lesson.id, concept: "Chlorophyll" });
      expect(second.status).toBe(202);
      expect(((await second.json()) as { deduped?: boolean }).deduped).toBe(true);
    } finally {
      await s.close();
    }
  });

  it("returns a saved explanation by canonical concept and refuses unknown ones", async () => {
    const s = await setup();
    try {
      const empty = await s.get(s.lesson.id, "chlorophyll");
      expect(empty.status).toBe(404);

      s.app.repos.remedialRepo.insert({
        id: crypto.randomUUID(),
        canvas_id: s.canvas,
        concept: "Chlorophyll",
        source_lesson_id: s.lesson.id,
        blocks: [
          { type: "heading", text: "Why leaves look green" },
          { type: "prose", text: "Chlorophyll absorbs red and blue light and reflects green." },
        ],
        citations: [{ block_index: 1, citation: { material_id: chunk.material_id, material_title: chunk.material_title, chunk_id: null, quote: "Chlorophyll inside the chloroplast absorbs red and blue light.", start_char: 0, end_char: 58, page: 1, at_ms: null, label: "page 1" } }],
        created_at: Date.now(),
      });
      const found = await s.get(s.lesson.id, "CHLOROPHYLL");
      expect(found.status).toBe(200);
      const saved = (await found.json()) as { remedial: { concept: string; blocks: unknown[] } };
      expect(saved.remedial.concept).toBe("chlorophyll");
      expect(saved.remedial.blocks).toHaveLength(2);

      const cached = await s.post({ lesson_id: s.lesson.id, concept: "chlorophyll" });
      expect(cached.status).toBe(200);
      expect(((await cached.json()) as { cached?: boolean }).cached).toBe(true);
    } finally {
      await s.close();
    }
  });

  it("keeps explanations inside their workspace", async () => {
    const s = await setup();
    try {
      expect((await s.post({ lesson_id: s.lesson.id, concept: "chlorophyll" }, s.other)).status).toBe(404);
      expect((await s.get(s.lesson.id, "chlorophyll", s.other)).status).toBe(404);
      expect((await s.post({ lesson_id: s.lesson.id }, s.canvas)).status).toBe(400);
    } finally {
      await s.close();
    }
  });
});
