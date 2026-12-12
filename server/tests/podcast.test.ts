import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { FsrsScheduler } from "../src/review/fsrs.js";
import type { NodeEntity } from "@canvas-learn/shared";
import type { TtsProvider } from "../src/media/tts.js";
import { ffmpegBin, probeDurationMs, runFfmpeg } from "../src/media/ffmpeg.js";

const ANSWER =
  "Photosynthesis converts light energy into chemical energy. Chloroplasts contain chlorophyll, which absorbs light. The light reactions produce ATP and NADPH. The Calvin cycle fixes carbon dioxide into sugar.";

const SCRIPT = {
  title: "How a leaf makes sugar",
  turns: [
    {
      speaker: "host",
      chapter: "Light becomes energy",
      text: "I always wondered how a plant turns sunlight into something it can actually use.",
      // Paraphrased on purpose: grounding must replace it with a real sentence.
      source_quote: "plants turn sunlight into stored chemical energy",
    },
    { speaker: "guest", chapter: "Light becomes energy", text: "It converts light energy into chemical energy, inside the chloroplast." },
    { speaker: "host", chapter: "Chlorophyll's job", text: "And what is doing the absorbing there?" },
    { speaker: "guest", chapter: "Chlorophyll's job", text: "Chlorophyll absorbs the light. Without it the whole process has nothing to start from.", source_quote: "Chloroplasts contain chlorophyll, which absorbs light." },
    { speaker: "host", chapter: "Two stages", text: "So what happens after the light is absorbed?" },
    { speaker: "guest", chapter: "Two stages", text: "The light reactions make ATP and NADPH, and then the Calvin cycle spends them." },
    { speaker: "host", chapter: "Two stages", text: "And the sugar comes from carbon dioxide?" },
    { speaker: "guest", chapter: "Two stages", text: "Exactly. The Calvin cycle fixes carbon dioxide into sugar." },
  ],
};

function makeNode(canvasId: string, over: Partial<NodeEntity> = {}): NodeEntity {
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
    ...over,
  };
}

describe("podcast job (real ffmpeg, fake voices)", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;
  let node: NodeEntity;

  const fakeTts: TtsProvider = {
    name: "test-double",
    available: async () => true,
    listVoices: async () => ["Host Voice", "Guest Voice"],
    synthesize: async (_text, outPath) => {
      await runFfmpeg(ffmpegBin(), ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.4", "-ar", "22050", "-ac", "1", outPath]);
    },
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-podcast-"));
    created = createApp(path.join(dir, "app.db"), { tts: fakeTts });
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;

    const c = await fetch(`${base}/api/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Biology" }),
    });
    canvasId = ((await c.json()) as { id: string }).id;
    node = makeNode(canvasId);
    created.repos.nodeRepo.insert(node);
    Object.assign(created.router, { generateJsonWithRetry: async () => SCRIPT });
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

  const post = (url: string, body: unknown) =>
    fetch(`${base}${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("refuses unfinished answers and foreign workspaces", async () => {
    const other = await post("/api/canvases", { title: "Other" });
    const otherId = ((await other.json()) as { id: string }).id;
    const foreign = makeNode(otherId);
    created.repos.nodeRepo.insert(foreign);
    expect((await post(`/api/canvases/${canvasId}/podcasts`, { node_id: foreign.id })).status).toBe(404);

    const pending = makeNode(canvasId, { status: "pending", answer_text: "" });
    created.repos.nodeRepo.insert(pending);
    expect((await post(`/api/canvases/${canvasId}/podcasts`, { node_id: pending.id })).status).toBe(400);
    expect((await post(`/api/canvases/${canvasId}/podcasts`, {})).status).toBe(400);
  });

  it("renders an MP3 with grounded chapters, a transcript and captions", { timeout: 120_000 }, async () => {
    const create = await post(`/api/canvases/${canvasId}/podcasts`, { node_id: node.id });
    expect(create.status).toBe(202);
    const { job } = (await create.json()) as { job: { id: string } };

    const dupe = await post(`/api/canvases/${canvasId}/podcasts`, { node_id: node.id });
    expect(((await dupe.json()) as { deduped?: boolean }).deduped).toBe(true);

    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.state, done.error ?? "no error").toBe("succeeded");
    expect(done.result).toMatchObject({ chapters: 3, turns: 8 });

    const assets = (await (await fetch(`${base}/api/canvases/${canvasId}/media`)).json()) as {
      id: string;
      kind: string;
      mime: string;
      bytes: number;
      duration_ms: number;
      meta: {
        chapters: { title: string; start_ms: number; end_ms: number; source_quote: string }[];
        transcript: { speaker: string; text: string; start_ms: number; end_ms: number }[];
        source_node_id: string;
        single_voice: boolean;
        voices: { host: string; guest: string };
      };
    }[];
    const podcast = assets.find((a) => a.kind === "podcast")!;
    expect(podcast).toBeDefined();
    expect(podcast.mime).toBe("audio/mpeg");
    expect(podcast.bytes).toBeGreaterThan(4000);
    expect(podcast.duration_ms).toBeGreaterThan(2500);
    expect(podcast.meta.source_node_id).toBe(node.id);
    expect(podcast.meta.single_voice).toBe(false);
    expect(podcast.meta.voices.host).toBe("Host Voice");
    expect(podcast.meta.voices.guest).toBe("Guest Voice");

    expect(podcast.meta.chapters.map((c) => c.title)).toEqual(["Light becomes energy", "Chlorophyll's job", "Two stages"]);
    expect(podcast.meta.chapters[0]!.start_ms).toBe(0);
    for (let i = 1; i < podcast.meta.chapters.length; i++) {
      expect(podcast.meta.chapters[i]!.start_ms).toBeGreaterThanOrEqual(podcast.meta.chapters[i - 1]!.end_ms);
    }
    for (const c of podcast.meta.chapters) expect(ANSWER).toContain(c.source_quote);

    expect(podcast.meta.transcript).toHaveLength(8);
    expect(podcast.meta.transcript[0]!.start_ms).toBe(0);
    expect(podcast.meta.transcript.map((t) => t.speaker)[0]).toBe("host");
    expect(podcast.meta.transcript.at(-1)!.end_ms).toBeGreaterThan(2500);

    const stream = await fetch(`${base}/api/media/${podcast.id}?canvas_id=${canvasId}`, { headers: { Range: "bytes=0-1023" } });
    expect(stream.status).toBe(206);
    expect(stream.headers.get("content-type")).toBe("audio/mpeg");
    expect((await stream.arrayBuffer()).byteLength).toBe(1024);

    const probed = await probeDurationMs(created.media.abs(`${canvasId}/${podcast.id}.mp3`));
    expect(probed).toBeGreaterThan(2000);

    const captions = await fetch(`${base}/api/media/${podcast.id}/captions?canvas_id=${canvasId}`);
    expect(captions.status).toBe(200);
    const vtt = await captions.text();
    expect(vtt.startsWith("WEBVTT")).toBe(true);
    expect(vtt.match(/-->/g)).toHaveLength(8);
    expect(vtt).toContain("Host:");
    expect(vtt).toContain("Chlorophyll absorbs the light");
  });

  it("keeps a podcast scoped to its workspace", { timeout: 30_000 }, async () => {
    const assets = (await (await fetch(`${base}/api/canvases/${canvasId}/media`)).json()) as { id: string; kind: string }[];
    const podcast = assets.find((a) => a.kind === "podcast")!;
    const other = await post("/api/canvases", { title: "Elsewhere" });
    const otherId = ((await other.json()) as { id: string }).id;
    expect((await fetch(`${base}/api/media/${podcast.id}?canvas_id=${otherId}`)).status).toBe(404);
    expect((await fetch(`${base}/api/media/${podcast.id}/captions?canvas_id=${otherId}`)).status).toBe(404);
  });

  it("reports a bad script instead of saving a silent episode", { timeout: 30_000 }, async () => {
    Object.assign(created.router, { generateJsonWithRetry: async () => ({ title: "Too short", turns: [{ speaker: "host", text: "Hi" }] }) });
    const create = await post(`/api/canvases/${canvasId}/podcasts`, { node_id: node.id });
    const { job } = (await create.json()) as { job: { id: string } };
    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.state).toBe("failed");
    expect(done.error ?? "").toMatch(/shape/i);
  });
});
