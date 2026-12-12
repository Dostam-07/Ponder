import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { ffmpegBin, runFfmpeg } from "../src/media/ffmpeg.js";
import { parseWhisperJson, srtToTimed, timeAt } from "../src/media/transcript.js";
import type { AsrProvider } from "../src/media/asr.js";
import { attributeBlocks } from "../src/pipeline/citations.js";
import { formatTimestamp } from "@canvas-learn/shared";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const FIRST = "Chlorophyll absorbs red and blue light inside the chloroplast and reflects green wavelengths. ".repeat(9).trim();
const SECOND = "The Calvin cycle fixes carbon dioxide into sugar using ATP from the light reactions. ".repeat(9).trim();
const TRANSCRIPT = `${FIRST}\n\n${SECOND}`;
const SECOND_AT = FIRST.length + 2;

const timedAsr: AsrProvider = {
  name: "fake-timed-whisper",
  available: async () => true,
  transcribe: async () => ({
    text: TRANSCRIPT,
    provider: "fake-timed-whisper",
    time_map: [
      { start: 0, end: FIRST.length, at_ms: 0 },
      { start: SECOND_AT, end: TRANSCRIPT.length, at_ms: 65_000 },
    ],
  }),
};

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-ts-"));
  dirs.push(dir);
  const app = createApp(path.join(dir, "app.db"), {
    asr: timedAsr,
    embedder: { model: "off", available: async () => false, embed: async () => [] },
  });
  const server = app.app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const canvas = ((await (
    await fetch(`${base}/api/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Lecture" }),
    })
  ).json()) as { id: string }).id;

  const wav = path.join(dir, "lecture.wav");
  await runFfmpeg(ffmpegBin(), ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.2", "-ar", "16000", "-ac", "1", wav]);
  const upload = await fetch(`${base}/api/materials/upload`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename: "lecture.wav", content_base64: fs.readFileSync(wav).toString("base64"), canvas_id: canvas }),
  });
  expect(upload.status).toBe(202);
  await app.jobs.runOnce();
  const material = app.repos.materialRepo.listForCanvas(canvas).find((m) => m.kind === "audio");
  if (!material) throw new Error("transcription produced no source");
  return { app, base, canvas, materialId: material.id, close: async () => {
    await new Promise<void>((r) => server.close(() => r()));
    app.close();
  } };
}

describe("timed transcripts", () => {
  it("keeps cue times out of the text but in the map", () => {
    const srt = [
      "1\n00:00:01,000 --> 00:00:03,500\nChlorophyll absorbs light.",
      "2\n01:05,000 --> 01:08,250\nThe Calvin cycle fixes carbon.",
    ].join("\n\n");
    const timed = srtToTimed(srt);
    expect(timed.text).toBe("Chlorophyll absorbs light. The Calvin cycle fixes carbon.");
    expect(timed.text).not.toContain("-->");
    expect(timed.time_map).toEqual([{ start: 0, end: timed.text.length, at_ms: 1000 }]);
    expect(timeAt(timed.time_map, 20)).toBe(1000);
  });

  it("parses both Whisper JSON shapes", () => {
    const openai = parseWhisperJson(
      JSON.stringify({ text: "x", segments: [{ start: 0, end: 2.5, text: " Hello there" }, { start: 65, end: 67, text: " Calvin" }] }),
    );
    expect(openai?.text).toBe("Hello there\n\nCalvin");
    expect(openai?.time_map[1]).toEqual({ start: 13, end: 19, at_ms: 65_000 });

    const cpp = parseWhisperJson(
      JSON.stringify({ transcription: [{ text: "Hello", offsets: { from: 0, to: 2400 } }, { text: "World", timestamps: { from: "00:01:05,000" } }] }),
    );
    expect(cpp?.text).toBe("Hello\n\nWorld");
    expect(cpp?.time_map[1]?.at_ms).toBe(65_000);
    expect(parseWhisperJson("not json")).toBeNull();
  });

  it("stores the map, timestamps passages, and serves a timed excerpt", async () => {
    const s = await setup();
    try {
      const material = s.app.repos.materialRepo.get(s.materialId)!;
      expect(material.time_map).toHaveLength(2);
      const chunks = s.app.repos.chunkRepo.listForMaterial(s.canvas, s.materialId);
      expect(chunks.length).toBeGreaterThan(1);
      expect(chunks.some((c) => c.time_ms === 65_000)).toBe(true);

      const excerpt = (await (
        await fetch(`${s.base}/api/materials/${s.materialId}/excerpt?canvas_id=${s.canvas}&start=${SECOND_AT}&end=${SECOND_AT + 40}`)
      ).json()) as { at_ms: number | null; page: number | null };
      expect(excerpt.at_ms).toBe(65_000);
      expect(excerpt.page).toBeNull();
    } finally {
      await s.close();
    }
  });

  it("labels a citation with its time instead of a passage number", async () => {
    const s = await setup();
    try {
      const result = await (await fetch(`${s.base}/api/canvases/${s.canvas}/retrieve?q=carbon%20dioxide%20sugar`)).json() as {
        chunks: { at_ms: number | null; text: string }[];
      };
      const chunk = result.chunks.find((c) => c.text.includes("Calvin"));
      expect(chunk?.at_ms).toBe(65_000);

      const [cited] = attributeBlocks(
        [{ type: "prose", text: "The Calvin cycle fixes carbon dioxide into sugar." }],
        [
          {
            chunk_id: crypto.randomUUID(),
            material_id: s.materialId,
            material_title: "Lecture",
            ord: 1,
            text: chunk!.text,
            score: 1,
            start_char: SECOND_AT,
            end_char: TRANSCRIPT.length,
            page: null,
            at_ms: chunk!.at_ms,
          },
        ],
      );
      expect(cited?.citation.at_ms).toBe(65_000);
      expect(cited?.citation.label).toBe("1:05");
      expect(formatTimestamp(3_725_000)).toBe("1:02:05");
    } finally {
      await s.close();
    }
  });
});
