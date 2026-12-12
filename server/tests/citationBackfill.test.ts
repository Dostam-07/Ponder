import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { LessonBlock } from "@canvas-learn/shared";
import { createApp } from "../src/app.js";
import { CourseRepo } from "../src/db/courseRepos.js";
import { CanvasRepo } from "../src/db/repos.js";
import { MaterialRepo } from "../src/db/learningRepos.js";
import { ChunkRepo } from "../src/db/chunkRepos.js";

const LIGHT = "Chlorophyll inside the chloroplast absorbs red and blue light. The green wavelengths are reflected, which is why leaves look green.";
const CALVIN = "The Calvin cycle fixes carbon dioxide into sugar using ATP from the light reactions.";

const BLOCKS: LessonBlock[] = [
  { type: "heading", text: "Chlorophyll and light" },
  { type: "prose", text: "Chlorophyll absorbs red and blue light inside the chloroplast, and the green light is reflected." },
  { type: "prose", text: "The Calvin cycle fixes carbon dioxide into sugar using ATP." },
  { type: "callout", text: "Mitochondria are a different organelle entirely." },
];

describe("citation backfill (existing lessons, prose untouched)", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;
  let otherId: string;
  let courseId: string;
  let otherCourseId: string;
  let lessonOne: string;
  let lessonTwo: string;
  let emptyLesson: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-citeback-"));
    created = createApp(path.join(dir, "app.db"), { embedder: { model: "off", available: async () => false, embed: async () => [] } });
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;

    const canvases = new CanvasRepo(created.dbForTests);
    canvasId = canvases.create("Biology").id;
    otherId = canvases.create("History").id;

    const materialId = crypto.randomUUID();
    new MaterialRepo(created.dbForTests).insert({
      id: materialId,
      kind: "text",
      title: "Biology notes",
      content: `${LIGHT}\n\n${CALVIN}`,
      char_count: LIGHT.length + CALVIN.length + 2,
      canvas_id: canvasId,
      summary: "",
      key_points: [],
      concepts: [],
      pages: [],
      time_map: [],
      indexed_at: Date.now(),
      chunk_count: 2,
      created_at: Date.now(),
    });
    new ChunkRepo(created.dbForTests).replaceForMaterial(canvasId, materialId, [
      { text: LIGHT, start_char: 0, end_char: LIGHT.length },
      { text: CALVIN, start_char: LIGHT.length + 2, end_char: LIGHT.length + 2 + CALVIN.length },
    ]);

    const courses = new CourseRepo(created.dbForTests);
    const course = courses.create(canvasId, crypto.randomUUID(), {
      title: "Photosynthesis",
      goal: "Explain light and sugar",
      modules: [
        {
          title: "Core",
          lessons: [
            { title: "Chlorophyll", objective: "Explain absorption", est_minutes: 3 },
            { title: "Calvin cycle", objective: "Explain carbon fixation", est_minutes: 3 },
            { title: "Unsourced lesson", objective: "Something else", est_minutes: 3 },
          ],
        },
      ],
    }, materialId);
    courseId = course.id;
    const lessons = courses.allLessons(canvasId, course.id);
    lessonOne = lessons[0]!.id;
    lessonTwo = lessons[1]!.id;
    emptyLesson = lessons[2]!.id;

    courses.setLesson(canvasId, lessonOne, { status: "ready", content: { blocks: BLOCKS, citations: [] } });
    courses.setLesson(canvasId, lessonTwo, {
      status: "ready",
      content: {
        blocks: [{ type: "prose", text: "The Calvin cycle fixes carbon into sugar." }],
        citations: [
          {
            block_index: 0,
            citation: {
              material_id: materialId,
              material_title: "Biology notes",
              chunk_id: null,
              quote: "The Calvin cycle fixes carbon dioxide into sugar using ATP from the light reactions.",
              start_char: LIGHT.length + 2,
              end_char: LIGHT.length + 2 + CALVIN.length,
              page: null, at_ms: null,label: "passage 2",
            },
          },
        ],
      },
    });

    const otherCourse = courses.create(otherId, crypto.randomUUID(), {
      title: "Elsewhere",
      goal: "Nothing",
      modules: [{ title: "M", lessons: [{ title: "L", objective: "O", est_minutes: 3 }] }],
    }, null);
    otherCourseId = otherCourse.id;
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

  const post = (url: string, body?: unknown) =>
    fetch(`${base}${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });

  it("traces an existing lesson without changing a single word of its prose", { timeout: 30_000 }, async () => {
    const res = await post(`/api/canvases/${canvasId}/citations/backfill`, { course_id: courseId });
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: { id: string } };
    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.state, done.error ?? "no error").toBe("succeeded");
    expect(done.result).toMatchObject({ updated: 1, skipped: 1 });

    const courses = new CourseRepo(created.dbForTests);
    const lesson = courses.getLesson(canvasId, lessonOne)!;
    expect(lesson.content!.blocks).toEqual(BLOCKS); // prose untouched
    expect(lesson.content!.citations.length).toBeGreaterThanOrEqual(2);
    for (const c of lesson.content!.citations) {
      const source = lesson.content!.blocks[c.block_index]!;
      if (source.type === "check") continue;
      expect(c.citation.quote.length).toBeGreaterThan(10);
      expect(`${LIGHT}\n\n${CALVIN}`).toContain(c.citation.quote);
      expect(c.citation.material_title).toBe("Biology notes");
    }

    // The already-cited lesson was skipped, not rewritten.
    const skipped = courses.getLesson(canvasId, lessonTwo)!;
    expect(skipped.content!.citations).toHaveLength(1);
  });

  it("is idempotent: a second run has nothing to update", { timeout: 30_000 }, async () => {
    const res = await post(`/api/canvases/${canvasId}/citations/backfill`, { course_id: courseId });
    const { job } = (await res.json()) as { job: { id: string } };
    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.result).toMatchObject({ updated: 0, skipped: 2 });
  });

  it("re-traces everything when forced", { timeout: 30_000 }, async () => {
    const res = await post(`/api/canvases/${canvasId}/citations/backfill`, { course_id: courseId, force: true });
    const { job } = (await res.json()) as { job: { id: string } };
    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.result).toMatchObject({ updated: 2, skipped: 0 });
  });

  it("says a lesson has no indexed source instead of inventing citations", { timeout: 30_000 }, async () => {
    const courses = new CourseRepo(created.dbForTests);
    courses.setLesson(canvasId, emptyLesson, { status: "ready", content: { blocks: [{ type: "prose", text: "A brand new claim with no source behind it." }], citations: [] } });
    // Hide the sources by pointing the third lesson at a course with no source and no chunks? It shares the course,
    // so run a workspace-wide backfill on a canvas that has no chunks at all.
    const emptyCanvas = new CanvasRepo(created.dbForTests).create("Empty");
    const c = courses.create(emptyCanvas.id, crypto.randomUUID(), {
      title: "No sources",
      goal: "Nothing to trace",
      modules: [{ title: "M", lessons: [{ title: "L", objective: "O", est_minutes: 3 }] }],
    }, null);
    const l = courses.allLessons(emptyCanvas.id, c.id)[0]!;
    courses.setLesson(emptyCanvas.id, l.id, { status: "ready", content: { blocks: [{ type: "prose", text: "Uncited prose." }], citations: [] } });

    const res = await post(`/api/canvases/${emptyCanvas.id}/citations/backfill`, { course_id: c.id });
    const { job } = (await res.json()) as { job: { id: string } };
    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.state).toBe("succeeded");
    expect(done.result).toMatchObject({ updated: 0, no_source: 1 });
    expect(courses.getLesson(emptyCanvas.id, l.id)!.content!.citations).toHaveLength(0);
  });

  it("refuses a course from another workspace", async () => {
    const res = await post(`/api/canvases/${otherId}/citations/backfill`, { course_id: courseId });
    expect(res.status).toBe(404);
    const res2 = await post(`/api/canvases/${canvasId}/citations/backfill`, { course_id: otherCourseId });
    expect(res2.status).toBe(404);
  });
});
