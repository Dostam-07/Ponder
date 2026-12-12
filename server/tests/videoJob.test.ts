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
  title: "How photosynthesis stores energy",
  scenes: [
    {
      title: "Light becomes chemical energy",
      narration: "Plants convert light into stored chemical energy.",
      bullets: ["Energy conversion"],
      source_quote: "Photosynthesis converts light energy into chemical energy.",
    },
    {
      title: "Where it happens",
      narration: "Chloroplasts hold chlorophyll, the pigment that absorbs light.",
      bullets: ["Chlorophyll absorbs light"],
      source_quote: "Chloroplasts contain chlorophyll, which absorbs light.",
    },
    {
      title: "Two stages",
      narration: "The light reactions make ATP and NADPH; the Calvin cycle fixes carbon.",
      bullets: ["Light reactions", "Calvin cycle"],
      // Deliberately paraphrased: grounding must replace it with a real sentence.
      source_quote: "Calvin cycle carbon fixation happens in the stroma",
    },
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
    key_terms: ["chlorophyll"],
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

describe("explainer video job (real ffmpeg, fake voice)", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;
  let node: NodeEntity;

  const fakeTts: TtsProvider = {
    name: "test-voice",
    available: async () => true,
    listVoices: async () => ["Test Narrator"],
    synthesize: async (_text, outPath) => {
      await runFfmpeg(ffmpegBin(), [
        "-y",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=0.5",
        "-ar",
        "22050",
        "-ac",
        "1",
        outPath,
      ]);
    },
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-video-"));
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

    Object.assign(created.router, {
      generateJsonWithRetry: async () => SCRIPT,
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

  it("rejects a source answer from another workspace or one that is not ready", async () => {
    const other = await fetch(`${base}/api/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Other" }),
    });
    const otherId = ((await other.json()) as { id: string }).id;
    const foreignNode = makeNode(otherId);
    created.repos.nodeRepo.insert(foreignNode);
    const foreign = await fetch(`${base}/api/canvases/${canvasId}/videos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: foreignNode.id }),
    });
    expect(foreign.status).toBe(404);

    const pending = makeNode(canvasId, { status: "pending", answer_text: "" });
    created.repos.nodeRepo.insert(pending);
    const notReady = await fetch(`${base}/api/canvases/${canvasId}/videos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: pending.id }),
    });
    expect(notReady.status).toBe(400);
  });

  it("renders a narrated MP4 with chapters, captions and a grounded quote per scene", { timeout: 60_000 }, async () => {
    const create = await fetch(`${base}/api/canvases/${canvasId}/videos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: node.id }),
    });
    expect(create.status).toBe(202);
    const { job } = (await create.json()) as { job: { id: string; state: string } };
    expect(job.state).toBe("queued");

    // A double click must not queue a second render.
    const dupe = await fetch(`${base}/api/canvases/${canvasId}/videos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: node.id }),
    });
    expect(dupe.status).toBe(202);
    expect(((await dupe.json()) as { deduped?: boolean }).deduped).toBe(true);

    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.state).toBe("succeeded");
    expect(done.progress).toBe(100);

    const assets = (await (await fetch(`${base}/api/canvases/${canvasId}/media`)).json()) as {
      id: string;
      kind: string;
      mime: string;
      bytes: number;
      duration_ms: number;
      meta: { chapters: { title: string; start_ms: number; end_ms: number; source_quote: string }[]; source_node_id: string; caption_path: string };
    }[];
    const video = assets.find((a) => a.kind === "video")!;
    expect(video).toBeDefined();
    expect(video.mime).toBe("video/mp4");
    expect(video.bytes).toBeGreaterThan(10_000);
    expect(video.meta.source_node_id).toBe(node.id);
    expect(video.meta.chapters).toHaveLength(3);
    expect(video.meta.chapters[0]!.start_ms).toBe(0);
    expect(video.meta.chapters[0]!.end_ms).toBeGreaterThan(0);
    expect(video.meta.chapters[1]!.start_ms).toBeGreaterThanOrEqual(video.meta.chapters[0]!.end_ms - 1);
    // Every chapter is traceable to the answer, including the paraphrased one.
    for (const c of video.meta.chapters) expect(ANSWER).toContain(c.source_quote);

    // The file is a real, seekable MP4 of the expected length.
    const stream = await fetch(`${base}/api/media/${video.id}?canvas_id=${canvasId}`, { headers: { Range: "bytes=0-1023" } });
    expect(stream.status).toBe(206);
    expect(stream.headers.get("content-type")).toBe("video/mp4");
    expect((await stream.arrayBuffer()).byteLength).toBe(1024);
    expect(video.duration_ms).toBeGreaterThan(1500);
    const probed = await probeDurationMs(created.media.abs(`${canvasId}/${video.id}.mp4`));
    expect(probed).toBeGreaterThan(1000);

    const captions = await fetch(`${base}/api/media/${video.id}/captions?canvas_id=${canvasId}`);
    expect(captions.status).toBe(200);
    const vtt = await captions.text();
    expect(vtt.startsWith("WEBVTT")).toBe(true);
    expect(vtt.match(/-->/g)).toHaveLength(3);
    expect(vtt).toContain("Chloroplasts hold chlorophyll");
  });

  it("refuses captions and media from a different workspace", { timeout: 30_000 }, async () => {
    const assets = (await (await fetch(`${base}/api/canvases/${canvasId}/media`)).json()) as { id: string; kind: string }[];
    const video = assets.find((a) => a.kind === "video")!;
    const other = await fetch(`${base}/api/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Elsewhere" }),
    });
    const otherId = ((await other.json()) as { id: string }).id;
    expect((await fetch(`${base}/api/media/${video.id}?canvas_id=${otherId}`)).status).toBe(404);
    expect((await fetch(`${base}/api/media/${video.id}/captions?canvas_id=${otherId}`)).status).toBe(404);
  });
});
