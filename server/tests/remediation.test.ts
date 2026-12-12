import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import type { CoursePlan, RemediationPlan } from "@canvas-learn/shared";

const dirs: string[] = [];

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-remediation-"));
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
          {
            title: "Capturing light",
            objective: "Say what chlorophyll absorbs and why leaves look green",
            est_minutes: 3,
          },
          { title: "The Calvin cycle", objective: "Explain carbon fixation", est_minutes: 4 },
        ],
      },
    ],
  };
  const course = app.repos.courseRepo.create(canvas, crypto.randomUUID(), plan, null);
  const [first, second] = course.modules[0]!.lessons;
  app.repos.courseRepo.setStatus(canvas, course.id, "active");
  app.repos.courseRepo.setLesson(canvas, first!.id, {
    status: "ready",
    content: {
      blocks: [
        { type: "heading", text: "Chlorophyll" },
        { type: "prose", text: "Chlorophyll absorbs red and blue light." },
        { type: "check", concept: "chlorophyll", prompt: "What does chlorophyll absorb?", answer: "Red and blue light" },
      ],
      citations: [
        {
          block_index: 1,
          citation: {
            material_id: crypto.randomUUID(),
            material_title: "Biology handout",
            chunk_id: null,
            quote: "Chlorophyll absorbs red and blue light.",
            start_char: 0,
            end_char: 37,
            page: 1,
            at_ms: null,
            label: "page 1",
          },
        },
      ],
    },
  });
  app.repos.courseRepo.setLesson(canvas, second!.id, {
    status: "ready",
    content: {
      blocks: [
        { type: "prose", text: "The Calvin cycle fixes carbon dioxide into sugar." },
        { type: "check", concept: "carbon fixation", prompt: "What does the Calvin cycle fix?", answer: "Carbon dioxide" },
      ],
      citations: [],
    },
  });

  const remediate = (lessonId: string, concept: string, canvasId = canvas) =>
    fetch(`${base}/api/lessons/${lessonId}/remediation?canvas_id=${canvasId}&concept=${encodeURIComponent(concept)}`);

  return { app, base, canvas, other, course, first: first!, second: second!, remediate, close: async () => {
    await new Promise<void>((r) => server.close(() => r()));
    app.close();
  } };
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("next-best-lesson remediation", () => {
  it("sends the learner back to the earlier lesson that covers the concept", async () => {
    const s = await setup();
    try {
      const plan = (await (await s.remediate(s.second.id, "chlorophyll")).json()) as RemediationPlan;
      expect(plan.target?.lesson_id).toBe(s.first.id);
      expect(plan.target?.module_title).toBe("Light reactions");
      expect(plan.target?.reason).toContain("chlorophyll");
      expect(plan.target?.citation?.page).toBe(1);
      expect(plan.mastery.status).toBe("new");
      expect(plan.note).toContain("before trying this check again");
    } finally {
      await s.close();
    }
  });

  it("reports no target honestly when nothing in the course covers the concept", async () => {
    const s = await setup();
    try {
      const plan = (await (await s.remediate(s.second.id, "mitochondria")).json()) as RemediationPlan;
      expect(plan.target).toBeNull();
      expect(plan.note).toContain("No other lesson in this course covers");
    } finally {
      await s.close();
    }
  });

  it("surfaces mastery state from the workspace's own rows", async () => {
    const s = await setup();
    try {
      const now = Date.now();
      s.app.repos.conceptMasteryRepo.upsert({
        canvas_id: s.canvas,
        concept: "chlorophyll",
        review_state: {
          due_at: now + 86_400_000,
          interval_days: 3,
          ease: 2.5,
          stability: 4.2,
          difficulty: 3,
          last_reviewed_at: now,
          times_reviewed: 2,
        },
        created_at: now,
        updated_at: now,
      });
      const plan = (await (await s.remediate(s.second.id, "Chlorophyll")).json()) as RemediationPlan;
      expect(plan.mastery).toMatchObject({ status: "reviewing", times_reviewed: 2, stability: 4.2 });

      s.app.repos.conceptMasteryRepo.upsert({
        canvas_id: s.canvas,
        concept: "chlorophyll",
        review_state: {
          due_at: now - 1000,
          interval_days: 1,
          ease: 2.5,
          stability: 1,
          difficulty: 4,
          last_reviewed_at: now - 86_400_000,
          times_reviewed: 3,
        },
        created_at: now,
        updated_at: now,
      });
      const lapsed = (await (await s.remediate(s.second.id, "chlorophyll")).json()) as RemediationPlan;
      expect(lapsed.mastery.status).toBe("lapsed");
    } finally {
      await s.close();
    }
  });

  it("rejects another workspace and a missing concept", async () => {
    const s = await setup();
    try {
      expect((await s.remediate(s.second.id, "chlorophyll", s.other)).status).toBe(404);
      const noConcept = await fetch(
        `${s.base}/api/lessons/${s.second.id}/remediation?canvas_id=${s.canvas}`,
      );
      expect(noConcept.status).toBe(400);
    } finally {
      await s.close();
    }
  });
});
