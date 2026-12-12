import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import type { CourseAccess, CoursePlan } from "@canvas-learn/shared";

const dirs: string[] = [];

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-prereq-"));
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
  const canvas = await mkCanvas("Photosynthesis");
  const other = await mkCanvas("Other");

  const plan: CoursePlan = {
    title: "Photosynthesis",
    goal: "Follow light to sugar",
    modules: [
      {
        title: "Light reactions",
        lessons: [
          { title: "Capturing light", objective: "What chlorophyll absorbs", est_minutes: 3 },
          { title: "The Calvin cycle", objective: "How carbon fixation works", est_minutes: 4 },
          { title: "A whole plant", objective: "How chlorophyll absorbs light feeds carbon fixation", est_minutes: 5 },
        ],
      },
    ],
  };
  const course = app.repos.courseRepo.create(canvas, crypto.randomUUID(), plan, null);
  const [first, second, third] = course.modules[0]!.lessons;
  app.repos.courseRepo.setStatus(canvas, course.id, "active");
  for (const lesson of [first!, second!, third!]) {
    app.repos.courseRepo.setLesson(canvas, lesson.id, {
      status: "ready",
      content: { blocks: [{ type: "prose", text: `${lesson.title} content.` }], citations: [] },
    });
  }

  const access = async (canvasId = canvas) =>
    (await (await fetch(`${base}/api/courses/${course.id}/access?canvas_id=${canvasId}`)).json()) as CourseAccess;
  const getLesson = (id: string, canvasId = canvas) => fetch(`${base}/api/lessons/${id}?canvas_id=${canvasId}`);
  const complete = (id: string, canvasId = canvas) =>
    fetch(`${base}/api/lessons/${id}/complete?canvas_id=${canvasId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
  const unlock = (id: string, canvasId = canvas) =>
    fetch(`${base}/api/lessons/${id}/unlock?canvas_id=${canvasId}`, { method: "POST" });

  return {
    app,
    base,
    canvas,
    other,
    course,
    first: first!,
    second: second!,
    third: third!,
    access,
    getLesson,
    complete,
    unlock,
    close: async () => {
      await new Promise<void>((r) => server.close(() => r()));
      app.close();
    },
  };
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("prerequisite gating", () => {
  it("opens the first lesson and locks later ones behind the lesson before them", async () => {
    const s = await setup();
    try {
      expect((await s.getLesson(s.first.id)).status).toBe(200);
      expect((await s.getLesson(s.second.id)).status).toBe(403);

      const map = await s.access();
      expect(map.lessons.map((l) => [l.lesson_id, l.locked])).toEqual([
        [s.first.id, false],
        [s.second.id, true],
        [s.third.id, true],
      ]);
      expect(map.lessons[1]?.blocked_by?.title).toBe("Capturing light");
      expect(map.lessons[1]?.blocked_by?.module_title).toBe("Light reactions");
    } finally {
      await s.close();
    }
  });

  it("blocks reading and completing a locked lesson, naming the blocker", async () => {
    const s = await setup();
    try {
      expect((await s.getLesson(s.second.id)).status).toBe(403);
      const blocked = await s.complete(s.third.id);
      expect(blocked.status).toBe(403);
      const body = (await blocked.json()) as { code?: string; error?: string; blocked_by?: { title: string } };
      expect(body.code).toBe("locked");
      expect(body.blocked_by?.title).toBe("The Calvin cycle");
      expect(body.error).toContain("The Calvin cycle");
    } finally {
      await s.close();
    }
  });

  it("unlocks the next lesson once the previous one is complete", async () => {
    const s = await setup();
    try {
      expect((await s.complete(s.first.id)).status).toBe(200);
      const map = await s.access();
      expect(map.lessons[1]?.locked).toBe(false);
      expect((await s.getLesson(s.second.id)).status).toBe(200);
      // The third lesson still waits for the second.
      expect(map.lessons[2]?.locked).toBe(true);
    } finally {
      await s.close();
    }
  });

  it("honours an explicit override, and the override survives a reload", async () => {
    const s = await setup();
    try {
      expect((await s.unlock(s.second.id)).status).toBe(200);
      expect((await s.getLesson(s.second.id)).status).toBe(200);
      const map = await s.access();
      expect(map.lessons[1]?.locked).toBe(false);
      expect(map.lessons[2]?.locked).toBe(true);
      expect((await s.complete(s.second.id)).status).toBe(200);
      // The third lesson depends on both earlier lessons, so finishing only the
      // second is not enough — the first is still outstanding.
      expect((await s.access()).lessons[2]?.locked).toBe(true);
      expect((await s.complete(s.first.id)).status).toBe(200);
      expect((await s.access()).lessons[2]?.locked).toBe(false);
    } finally {
      await s.close();
    }
  });

  it("needs a passing answer on the previous checkpoint, not just completion", async () => {
    const s = await setup();
    try {
      s.app.repos.courseRepo.setLesson(s.canvas, s.first.id, {
        content: {
          blocks: [
            { type: "prose", text: "Chlorophyll absorbs red and blue light." },
            { type: "check", concept: "chlorophyll", prompt: "What does chlorophyll absorb?", answer: "Red and blue light" },
          ],
          citations: [],
        },
      });
      expect((await s.complete(s.first.id)).status).toBe(200);

      const attempt = (verdict: "incorrect" | "correct") => ({
        id: crypto.randomUUID(),
        canvas_id: s.canvas,
        source_kind: "lesson" as const,
        source_id: s.first.id,
        ord: 0,
        concept: "chlorophyll",
        prompt: "What does chlorophyll absorb?",
        answer: "Green",
        verdict,
        score: verdict === "correct" ? 1 : 0,
        feedback: " ",
        created_at: Date.now(),
      });

      s.app.repos.checkpointRepo.insert(attempt("incorrect"));
      let map = await s.access();
      expect(map.lessons[1]?.locked).toBe(true);
      expect(map.lessons[1]?.reason).toBe("mastery");
      expect(map.lessons[1]?.missing_concepts).toEqual(["chlorophyll"]);
      const denied = await s.getLesson(s.second.id);
      expect(denied.status).toBe(403);
      expect(((await denied.json()) as { error: string }).error).toContain("chlorophyll");

      s.app.repos.checkpointRepo.insert(attempt("correct"));
      map = await s.access();
      expect(map.lessons[1]?.locked).toBe(false);
      expect((await s.getLesson(s.second.id)).status).toBe(200);
    } finally {
      await s.close();
    }
  });

  it("derives more than one prerequisite and enforces all of them", async () => {
    const s = await setup();
    try {
      const prereqs = s.app.repos.courseRepo.prerequisitesFor(s.canvas, s.course.id, s.third.id);
      expect(prereqs).toContain(s.second.id);
      expect(prereqs).toContain(s.first.id);

      // Reach and finish the second lesson without ever finishing the first.
      expect((await s.unlock(s.second.id)).status).toBe(200);
      expect((await s.complete(s.second.id)).status).toBe(200);

      const map = await s.access();
      const third = map.lessons.find((l) => l.lesson_id === s.third.id)!;
      expect(third.locked).toBe(true);
      expect(third.blockers.map((b) => b.lesson_id)).toContain(s.first.id);

      const denied = await s.getLesson(s.third.id);
      expect(denied.status).toBe(403);
      expect(((await denied.json()) as { error: string }).error).toContain("Capturing light");

      expect((await s.unlock(s.third.id)).status).toBe(200);
      expect((await s.getLesson(s.third.id)).status).toBe(200);
    } finally {
      await s.close();
    }
  });

  it("keeps gating inside its own workspace", async () => {
    const s = await setup();
    try {
      const foreign = await s.access(s.other);
      expect(foreign).not.toHaveProperty("lessons");
      expect((await s.getLesson(s.second.id, s.other)).status).toBe(404);
      expect((await s.unlock(s.second.id, s.other)).status).toBe(404);
    } finally {
      await s.close();
    }
  });
});
