import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { FsrsScheduler } from "../src/review/fsrs.js";
import type { NodeEntity } from "@canvas-learn/shared";
import type { TtsProvider } from "../src/media/tts.js";
import { ffmpegBin, runFfmpeg } from "../src/media/ffmpeg.js";

const ANSWER =
  "Photosynthesis converts light energy into chemical energy. Chloroplasts contain chlorophyll, which absorbs light. The light reactions produce ATP and NADPH. The Calvin cycle fixes carbon dioxide into sugar.";

const PLAN = {
  title: "Photosynthesis essentials",
  goal: "Explain how a plant turns light into stored sugar",
  modules: [
    {
      title: "Capturing light",
      lessons: [
        { title: "Light into chemical energy", objective: "Describe the energy conversion", est_minutes: 3 },
        { title: "Chlorophyll's role", objective: "Explain what chlorophyll absorbs", est_minutes: 3 },
      ],
    },
  ],
};

const LESSON = {
  blocks: [
    { type: "heading", text: "Light into chemical energy" },
    { type: "prose", text: "A plant does not store sunlight directly. It converts light energy into chemical energy inside the chloroplast." },
    { type: "prose", text: "The light reactions make ATP and NADPH, and the Calvin cycle spends them to build sugar from carbon dioxide." },
    { type: "example", text: "A leaf in sun makes sugar; the same leaf in the dark cannot run the light reactions." },
    // Deliberately paraphrased: the writer must replace it with a real sentence.
    { type: "source", quote: "carbon fixation happens after the light reactions", label: "Reviewer" },
  ],
};

const SCRIPT = {
  title: "Light into chemical energy",
  scenes: [
    {
      title: "Energy conversion",
      narration: "A plant converts light into chemical energy.",
      bullets: ["Light becomes chemistry"],
      source_quote: "Photosynthesis converts light energy into chemical energy.",
    },
    {
      title: "Two stages",
      narration: "ATP and NADPH from the light reactions power the Calvin cycle.",
      bullets: ["Light reactions", "Calvin cycle"],
      // Paraphrased on purpose: grounding must replace it with a lesson sentence.
      source_quote: "the calvin cycle uses atp to fix carbon",
    },
    {
      title: "What it means",
      narration: "Sugar made from carbon dioxide is stored energy the plant can use.",
      bullets: ["Stored sugar"],
      source_quote: "The Calvin cycle fixes carbon dioxide into sugar.",
    },
  ],
};

function makeNode(canvasId: string): NodeEntity {
  return {
    id: crypto.randomUUID(),
    canvas_id: canvasId,
    parent_id: null,
    branch_origin: "thread",
    status: "complete",
    title: "Photosynthesis",
    question: "How does photosynthesis store energy?",
    answer_text: ANSWER,
    key_terms: [],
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
  };
}

describe("courses and lessons (workspace-scoped)", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;
  let otherId: string;
  let courseId: string;

  const fakeTts: TtsProvider = {
    name: "test-voice",
    available: async () => true,
    listVoices: async () => ["Test Narrator"],
    synthesize: async (_text, outPath) => {
      await runFfmpeg(ffmpegBin(), ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.4", "-ar", "22050", "-ac", "1", outPath]);
    },
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-courses-"));
    created = createApp(path.join(dir, "app.db"), { tts: fakeTts });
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
    created.repos.nodeRepo.insert(makeNode(canvasId));

    Object.assign(created.router, {
      generateJsonWithRetry: async (_role: string, req: { prompt: string }) =>
        req.prompt.includes("Design the course plan") ? PLAN : LESSON,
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

  const post = (url: string, body?: unknown) =>
    fetch(`${base}${url}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });

  it("drafts a plan, then saves it as a course with lessons in order", async () => {
    const planRes = await post(`/api/canvases/${canvasId}/courses/plan`, {});
    expect(planRes.status).toBe(200);
    const { plan } = (await planRes.json()) as { plan: typeof PLAN };
    expect(plan.title).toBe(PLAN.title);
    expect(plan.modules[0]!.lessons).toHaveLength(2);

    const created2 = await post(`/api/canvases/${canvasId}/courses`, { plan });
    expect(created2.status).toBe(201);
    const { course } = (await created2.json()) as { course: { id: string; status: string; modules: { lessons: { id: string; ord: number; status: string }[] }[] } };
    courseId = course.id;
    expect(course.status).toBe("draft");
    expect(course.modules[0]!.lessons.map((l) => l.ord)).toEqual([0, 1]);
    expect(course.modules[0]!.lessons.every((l) => l.status === "planned")).toBe(true);

    const list = (await (await fetch(`${base}/api/canvases/${canvasId}/courses`)).json()) as {
      courses: { id: string; lesson_count: number; ready_count: number }[];
    };
    expect(list.courses).toHaveLength(1);
    expect(list.courses[0]!.lesson_count).toBe(2);
    expect(list.courses[0]!.ready_count).toBe(0);

    // The other workspace sees nothing, even with the real id.
    expect((await fetch(`${base}/api/courses/${courseId}?canvas_id=${otherId}`)).status).toBe(404);
    expect(((await (await fetch(`${base}/api/canvases/${otherId}/courses`)).json()) as { courses: unknown[] }).courses).toHaveLength(0);
  });

  it("refuses a plan when the workspace has no material and no topic", async () => {
    const res = await post(`/api/canvases/${otherId}/courses/plan`, {});
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/Finish an answer or add a source/);
  });

  it("writes every pending lesson, grounding each quote in the workspace answer", { timeout: 30_000 }, async () => {
    const gen = await post(`/api/courses/${courseId}/generate?canvas_id=${canvasId}`);
    expect(gen.status).toBe(202);
    const { job } = (await gen.json()) as { job: { id: string } };

    // A second click must not queue a second pass.
    const dupe = await post(`/api/courses/${courseId}/generate?canvas_id=${canvasId}`);
    expect(((await dupe.json()) as { deduped?: boolean }).deduped).toBe(true);

    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.state).toBe("succeeded");
    expect(done.result).toMatchObject({ generated: 2, failed: 0, total: 2 });

    const { course } = (await (await fetch(`${base}/api/courses/${courseId}?canvas_id=${canvasId}`)).json()) as {
      course: { status: string; modules: { lessons: { id: string; status: string; content: { blocks: { type: string; text?: string; quote?: string }[] } }[] }[] };
    };
    expect(course.status).toBe("active");
    const lessons = course.modules[0]!.lessons;
    expect(lessons.every((l) => l.status === "ready")).toBe(true);
    for (const l of lessons) {
      const blocks = l.content.blocks;
      expect(blocks.some((b) => b.type === "prose")).toBe(true);
      const source = blocks.find((b) => b.type === "source")!;
      expect(source).toBeDefined();
      expect(ANSWER).toContain(source.quote!);
    }

    // A generated course's structure is frozen; that is what editPlan reports.
    const patch = await fetch(`${base}/api/courses/${courseId}?canvas_id=${canvasId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan: PLAN }),
    });
    expect(patch.status).toBe(409);
  });

  it("tracks completion per workspace and closes the course when every lesson is done", async () => {
    const { course } = (await (await fetch(`${base}/api/courses/${courseId}?canvas_id=${canvasId}`)).json()) as {
      course: { modules: { lessons: { id: string }[] }[] };
    };
    const ids = course.modules.flatMap((m) => m.lessons.map((l) => l.id));

    const foreign = await post(`/api/lessons/${ids[0]}/complete?canvas_id=${otherId}`);
    expect(foreign.status).toBe(404);

    for (const id of ids) {
      const res = await post(`/api/lessons/${id}/complete?canvas_id=${canvasId}`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { lesson: { progress: { completed_at: number | null } }; completion: { total: number; done: number } };
      expect(body.lesson.progress.completed_at).toBeGreaterThan(0);
    }

    const after = (await (await fetch(`${base}/api/courses/${courseId}?canvas_id=${canvasId}`)).json()) as {
      course: { status: string; modules: { lessons: { progress: { completed_at: number } | null }[] }[] };
    };
    expect(after.course.status).toBe("completed");
    const list = (await (await fetch(`${base}/api/canvases/${canvasId}/courses`)).json()) as { courses: { completed_count: number }[] };
    expect(list.courses[0]!.completed_count).toBe(2);

    // The other workspace's view of its own course list stays empty.
    const otherList = (await (await fetch(`${base}/api/canvases/${otherId}/courses`)).json()) as { courses: unknown[] };
    expect(otherList.courses).toHaveLength(0);
  });

  it("turns one ready lesson into a video whose quotes come from the lesson itself", { timeout: 60_000 }, async () => {
    Object.assign(created.router, { generateJsonWithRetry: async () => SCRIPT });
    const { course } = (await (await fetch(`${base}/api/courses/${courseId}?canvas_id=${canvasId}`)).json()) as {
      course: { modules: { lessons: { id: string; content: { blocks: { type: string; text?: string; quote?: string }[] } }[] }[] };
    };
    const lesson = course.modules[0]!.lessons[0]!;
    const lessonText = lesson.content.blocks.map((b) => b.text ?? b.quote ?? "").join("\n\n");

    const res = await post(`/api/canvases/${canvasId}/videos`, { lesson_id: lesson.id });
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: { id: string } };
    expect(await created.jobs.runOnce()).toBe(true);
    const jr = created.repos.jobRepo.get(job.id)!;
    expect(jr.state, jr.error ?? "no error").toBe("succeeded");

    const assets = (await (await fetch(`${base}/api/canvases/${canvasId}/media`)).json()) as {
      id: string;
      kind: string;
      meta: { lesson_id: string; course_id: string; source_node_id: string | null; chapters: { source_quote: string }[] };
    }[];
    const video = assets.find((a) => a.kind === "video")!;
    expect(video.meta.lesson_id).toBe(lesson.id);
    expect(video.meta.course_id).toBe(courseId);
    expect(video.meta.source_node_id).toBeNull();
    for (const ch of video.meta.chapters) expect(lessonText).toContain(ch.source_quote);

    // A lesson video cannot be requested across workspaces, nor from an unwritten lesson.
    const foreign = await post(`/api/canvases/${otherId}/videos`, { lesson_id: lesson.id });
    expect(foreign.status).toBe(404);
  });
});
