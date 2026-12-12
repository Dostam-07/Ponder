import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { CourseRepo } from "../src/db/courseRepos.js";
import { prepareLessonContent } from "../src/pipeline/courseContent.js";
import type { MediaAsset } from "../src/db/jobRepos.js";

describe("checkpoint grading (scoped, server-resolved questions)", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;
  let otherId: string;
  let videoId: string;
  let lessonId: string;

  const CHECK = { prompt: "What does chlorophyll absorb?", answer: "Red and blue light.", concept: "chlorophyll" };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-check-"));
    created = createApp(path.join(dir, "app.db"), { embedder: { model: "off", available: async () => false, embed: async () => [] } });
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;

    const mk = async (title: string) => {
      const r = await fetch(`${base}/api/canvases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      return ((await r.json()) as { id: string }).id;
    };
    canvasId = await mk("Biology");
    otherId = await mk("History");

    videoId = crypto.randomUUID();
    const asset: MediaAsset = {
      id: videoId,
      canvas_id: canvasId,
      kind: "video",
      title: "Chlorophyll",
      mime: "video/mp4",
      bytes: 1000,
      duration_ms: 5000,
      path: `${canvasId}/${videoId}.mp4`,
      meta: {
        source_node_id: null,
        chapters: [
          { index: 0, title: "Light", start_ms: 0, end_ms: 2500, narration: "Chlorophyll absorbs light.", source_quote: "Chlorophyll absorbs light.", check: CHECK },
          { index: 1, title: "Sugar", start_ms: 2500, end_ms: 5000, narration: "Sugar is stored.", source_quote: "Sugar is stored." },
        ],
      },
      created_at: Date.now(),
    };
    created.repos.mediaRepo.insert(asset);

    const courses = new CourseRepo(created.dbForTests);
    const course = courses.create(canvasId, crypto.randomUUID(), {
      title: "Chlorophyll",
      goal: "Understand light capture",
      modules: [{ title: "Light", lessons: [{ title: "Absorbing light", objective: "Explain chlorophyll", est_minutes: 3 }] }],
    }, null);
    lessonId = courses.allLessons(canvasId, course.id)[0]!.id;
    courses.setLesson(canvasId, lessonId, {
      status: "ready",
      content: { blocks: [{ type: "prose", text: "Chlorophyll absorbs red and blue light." }, { type: "check", ...CHECK }], citations: [] },
    });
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

  const grade = (body: Record<string, unknown>) =>
    fetch(`${base}/api/checkpoints/grade`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("grades against the stored question and writes mastery", async () => {
    Object.assign(created.router, {
      generateJsonWithRetry: async () => ({ verdict: "correct", score: 0.92, feedback: "You named the exact pigments." }),
    });
    const res = await grade({ canvas_id: canvasId, source_kind: "video", source_id: videoId, ord: 0, answer: "It absorbs red and blue light" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      attempt: { verdict: string; concept: string; prompt: string; score: number; feedback: string };
      mastery: { concept: string; due_at: number; times_reviewed: number };
    };
    expect(body.attempt.verdict).toBe("correct");
    expect(body.attempt.prompt).toBe(CHECK.prompt);
    expect(body.attempt.concept).toBe("chlorophyll");
    expect(body.mastery.concept).toBe("chlorophyll");
    expect(body.mastery.times_reviewed).toBe(1);
    expect(body.mastery.due_at).toBeGreaterThan(Date.now());

    const stored = created.repos.conceptMasteryRepo.get(canvasId, "chlorophyll");
    expect(stored?.review_state.times_reviewed).toBe(1);
  });

  it("records a weaker answer, shortens the interval and never trusts a client question", async () => {
    Object.assign(created.router, {
      generateJsonWithRetry: async () => ({ verdict: "incorrect", score: 0.1, feedback: "Chlorophyll absorbs red and blue light, not sound." }),
    });
    const before = created.repos.conceptMasteryRepo.get(canvasId, "chlorophyll")!;
    const res = await grade({
      canvas_id: canvasId,
      source_kind: "video",
      source_id: videoId,
      ord: 0,
      answer: "It absorbs sound", // client cannot supply the expected answer
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { attempt: { verdict: string }; mastery: { due_at: number; times_reviewed: number } };
    expect(body.attempt.verdict).toBe("incorrect");
    expect(body.mastery.times_reviewed).toBe(2);
    expect(body.mastery.due_at).toBeLessThan(before.review_state.due_at);
  });

  it("grades a lesson checkpoint and lists attempts per source", async () => {
    Object.assign(created.router, {
      generateJsonWithRetry: async () => ({ verdict: "partial", score: 0.5, feedback: "Right idea, but name the colours." }),
    });
    const res = await grade({ canvas_id: canvasId, source_kind: "lesson", source_id: lessonId, ord: 0, answer: "It takes in light" });
    expect(res.status).toBe(200);

    const list = await fetch(`${base}/api/canvases/${canvasId}/checkpoints?source_kind=lesson&source_id=${lessonId}`);
    expect(list.status).toBe(200);
    const { attempts } = (await list.json()) as { attempts: { verdict: string; ord: number }[] };
    expect(attempts).toHaveLength(1);
    expect(attempts[0]!.verdict).toBe("partial");
    expect(attempts[0]!.ord).toBe(0);
  });

  it("refuses foreign sources and missing checkpoints", async () => {
    const foreignVideo = await grade({ canvas_id: otherId, source_kind: "video", source_id: videoId, ord: 0, answer: "anything" });
    expect(foreignVideo.status).toBe(404);

    const foreignLesson = await grade({ canvas_id: otherId, source_kind: "lesson", source_id: lessonId, ord: 0, answer: "anything" });
    expect(foreignLesson.status).toBe(404);

    // Chapter 1 has no checkpoint.
    const noCheck = await grade({ canvas_id: canvasId, source_kind: "video", source_id: videoId, ord: 1, answer: "anything" });
    expect(noCheck.status).toBe(404);

    const foreignList = await fetch(`${base}/api/canvases/${otherId}/checkpoints?source_kind=video&source_id=${videoId}`);
    expect(foreignList.status).toBe(404);
  });

  it("returns an error instead of a fake grade when the grader output is unusable", async () => {
    Object.assign(created.router, { generateJsonWithRetry: async () => ({ verdict: "correct" }) });
    const res = await grade({ canvas_id: canvasId, source_kind: "video", source_id: videoId, ord: 0, answer: "Red and blue" });
    expect(res.status).toBe(502);
    const list = await fetch(`${base}/api/canvases/${canvasId}/checkpoints?source_kind=video&source_id=${videoId}`);
    const { attempts } = (await list.json()) as { attempts: unknown[] };
    expect(attempts).toHaveLength(2); // the two earlier attempts, nothing from the failure
  });

  it("keeps exactly one check block in a generated lesson", () => {
    const raw = {
      blocks: [
        { type: "heading", text: "Light" },
        { type: "prose", text: "Chlorophyll absorbs light." },
        { type: "check", prompt: "What absorbs light?", answer: "Chlorophyll.", concept: "chlorophyll" },
        { type: "check", prompt: "Second check", answer: "Nope.", concept: "extra" },
        { type: "source", quote: "not in the source", label: "Book" },
      ],
    };
    const content = prepareLessonContent(raw, "Chlorophyll absorbs light in the chloroplast.");
    expect(content.blocks.filter((b) => b.type === "check")).toHaveLength(1);
    expect(content.blocks.filter((b) => b.type === "source")).toHaveLength(1);
  });
});
