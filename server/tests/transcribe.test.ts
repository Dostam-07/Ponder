import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { ffmpegBin, runFfmpeg } from "../src/media/ffmpeg.js";
import type { AsrProvider } from "../src/media/asr.js";

const TRANSCRIPT =
  "Chlorophyll inside the chloroplast absorbs red and blue light. The green wavelengths are reflected, which is why a leaf looks green. The captured energy drives the light reactions and produces ATP for the Calvin cycle.";

describe("recording upload → local transcription → source", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;
  let otherId: string;
  let wavBase64: string;
  let asrOnline = true;
  let transcribedCalls = 0;

  const fakeAsr: AsrProvider = {
    name: "fake-whisper",
    available: async () => asrOnline,
    transcribe: async () => {
      transcribedCalls++;
      return { text: TRANSCRIPT, provider: "fake-whisper", time_map: [] };
    },
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-asr-"));
    created = createApp(path.join(dir, "app.db"), {
      asr: fakeAsr,
      embedder: { model: "off", available: async () => false, embed: async () => [] },
    });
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

    const wav = path.join(dir, "lecture.wav");
    await runFfmpeg(ffmpegBin(), ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.2", "-ar", "16000", "-ac", "1", wav]);
    wavBase64 = fs.readFileSync(wav).toString("base64");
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

  const upload = (body: unknown) =>
    fetch(`${base}/api/materials/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("queues transcription instead of storing a binary as text", async () => {
    const res = await upload({ filename: "lecture.wav", content_base64: wavBase64, canvas_id: canvasId });
    expect(res.status).toBe(202);
    const body = (await res.json()) as { status: string; job: { kind: string; state: string } };
    expect(body.status).toBe("transcribing");
    expect(body.job.kind).toBe("transcribe_media");
    expect(body.job.state).toBe("queued");
    // No material exists until the transcript does.
    const list = (await (await fetch(`${base}/api/materials?canvas_id=${canvasId}`)).json()) as unknown[];
    expect(list).toHaveLength(0);
  });

  it("turns the transcript into an indexed source that retrieval can find", { timeout: 60_000 }, async () => {
    const jobs = created.repos.jobRepo.listForCanvas(canvasId);
    const job = jobs.find((j) => j.kind === "transcribe_media")!;
    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.state, done.error ?? "no error").toBe("succeeded");
    expect(transcribedCalls).toBe(1);
    const result = done.result as { material_id: string; chunks: number; chars: number; duration_ms: number };
    expect(result.chunks).toBeGreaterThan(0);
    expect(result.chars).toBeGreaterThan(100);
    expect(result.duration_ms).toBeGreaterThan(800);

    const materials = (await (await fetch(`${base}/api/materials?canvas_id=${canvasId}`)).json()) as {
      id: string;
      kind: string;
      title: string;
      chunk_count: number;
    }[];
    const material = materials.find((m) => m.id === result.material_id)!;
    expect(material.kind).toBe("audio");
    expect(material.title).toBe("lecture");
    expect(material.chunk_count).toBeGreaterThan(0);

    const full = (await (await fetch(`${base}/api/materials/${material.id}?canvas_id=${canvasId}`)).json()) as { content: string };
    expect(full.content).toContain("Chlorophyll inside the chloroplast");

    const found = (await (await fetch(`${base}/api/canvases/${canvasId}/retrieve?q=which%20colours%20chlorophyll%20absorbs`)).json()) as {
      chunks: { text: string; material_title: string }[];
    };
    expect(found.chunks.length).toBeGreaterThan(0);
    expect(found.chunks[0]!.text).toMatch(/Chlorophyll/);
    expect(found.chunks[0]!.material_title).toBe("lecture");

    // The recording is kept so a timestamp citation can play from its moment.
    const uploads = path.join(dir, "uploads");
    expect(fs.existsSync(uploads) ? fs.readdirSync(uploads).length : 0).toBe(1);
    const audio = await fetch(`${base}/api/materials/${material.id}/audio?canvas_id=${canvasId}`);
    expect(audio.status).toBe(200);
    expect(audio.headers.get("content-type")).toContain("audio/");
    expect((await audio.arrayBuffer()).byteLength).toBeGreaterThan(1000);
    const ranged = await fetch(`${base}/api/materials/${material.id}/audio?canvas_id=${canvasId}`, { headers: { Range: "bytes=0-99" } });
    expect(ranged.status).toBe(206);
    expect((await ranged.arrayBuffer()).byteLength).toBe(100);
    const denied = await fetch(`${base}/api/materials/${material.id}/audio?canvas_id=${otherId}`);
    expect(denied.status).toBe(404);
  });

  it("scopes the transcript to its workspace", async () => {
    const found = (await (await fetch(`${base}/api/canvases/${otherId}/retrieve?q=chlorophyll`)).json()) as { chunks: unknown[] };
    expect(found.chunks).toHaveLength(0);
    const otherList = (await (await fetch(`${base}/api/materials?canvas_id=${otherId}`)).json()) as unknown[];
    expect(otherList).toHaveLength(0);
  });

  it("fails with install guidance when no local engine exists, and stores nothing", { timeout: 30_000 }, async () => {
    asrOnline = false;
    const uploadsDir = path.join(dir, "uploads");
    const filesBefore = fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir).length : 0;
    const before = ((await (await fetch(`${base}/api/materials?canvas_id=${canvasId}`)).json()) as unknown[]).length;
    const res = await upload({ filename: "another.wav", content_base64: wavBase64, canvas_id: canvasId });
    expect(res.status).toBe(202);
    const { job } = (await res.json()) as { job: { id: string } };
    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.state).toBe("failed");
    expect(done.error ?? "").toMatch(/whisper|speech-to-text/i);
    expect(transcribedCalls).toBe(1);
    const after = ((await (await fetch(`${base}/api/materials?canvas_id=${canvasId}`)).json()) as unknown[]).length;
    expect(after).toBe(before);
    expect(fs.existsSync(uploadsDir) ? fs.readdirSync(uploadsDir).length : 0).toBe(filesBefore);
  });

  it("still accepts a normal text file through the same route", async () => {
    const res = await upload({
      filename: "notes.md",
      content_base64: Buffer.from("A short note about chlorophyll and light.").toString("base64"),
      canvas_id: canvasId,
    });
    expect(res.status).toBe(201);
    const material = (await res.json()) as { kind: string; title: string };
    expect(material.kind).toBe("text");
    expect(material.title).toBe("notes");
  });
});
