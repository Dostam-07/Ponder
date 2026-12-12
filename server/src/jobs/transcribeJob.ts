import fs from "node:fs";
import path from "node:path";
import type { SourceMaterial } from "@canvas-learn/shared";
import type { MaterialRepo } from "../db/learningRepos.js";
import type { ChunkRepo } from "../db/chunkRepos.js";
import type { Embedder } from "../embeddings/ollama.js";
import type { AsrProvider } from "../media/asr.js";
import type { JobRunner } from "./runner.js";
import { ffmpegBin, probeDurationMs, runFfmpeg } from "../media/ffmpeg.js";
import { chunkText } from "../ingest/chunk.js";
import { timeAt } from "../media/transcript.js";

export const TRANSCRIBE_MEDIA_KIND = "transcribe_media";

export interface TranscribeJobDeps {
  materials: MaterialRepo;
  chunks: ChunkRepo;
  asr: AsrProvider;
  embedder?: Embedder;
}

/**
 * Turn an uploaded recording into a normal source material.
 *
 * The audio track is extracted locally, transcribed by a local Whisper install,
 * then chunked and embedded exactly like a document — so citations, retrieval and
 * course generation work with no new code path. The uploaded file is deleted
 * whether the job succeeds or fails.
 */
export function registerTranscribeJob(jobs: JobRunner, deps: TranscribeJobDeps): void {
  jobs.register(TRANSCRIBE_MEDIA_KIND, async (ctx) => {
    const audioPath = typeof ctx.payload.audio_path === "string" ? ctx.payload.audio_path : "";
    const filename = typeof ctx.payload.filename === "string" ? ctx.payload.filename : "Recording";
    const title = (typeof ctx.payload.title === "string" && ctx.payload.title.trim()) || filename.replace(/\.[^.]+$/, "");
    if (!audioPath || !fs.existsSync(audioPath)) throw new Error("The uploaded recording is missing — try uploading it again");

    let keepAudio = false;
    try {
      if (!(await deps.asr.available())) {
        throw new Error(
          "No local speech-to-text engine found. Install openai-whisper (`pip install openai-whisper`) or whisper.cpp, or set CANVAS_WHISPER_BIN. Nothing is uploaded anywhere.",
        );
      }

      ctx.progress(5, "Extracting the audio track");
      const wav = path.join(ctx.scratchDir, "audio.wav");
      await runFfmpeg(
        ffmpegBin(),
        ["-y", "-i", audioPath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav],
        { signal: ctx.signal },
      );
      const durationMs = await probeDurationMs(wav);
      if (durationMs <= 0) throw new Error("That file has no audio track ffmpeg can read");

      ctx.progress(15, "Transcribing (this can take a few minutes)");
      const result = await deps.asr.transcribe(wav, ctx.scratchDir);
      if (ctx.signal.aborted) throw new Error("Cancelled");
      const text = result.text.trim();
      if (text.length < 40) throw new Error("The recording produced almost no speech — check the audio and try again");

      ctx.progress(75, "Saving the transcript");
      const material: SourceMaterial = {
        id: crypto.randomUUID(),
        kind: "audio",
        title: title.slice(0, 160),
        content: text.slice(0, 400_000),
        char_count: Math.min(text.length, 400_000),
        canvas_id: ctx.canvasId,
        summary: "",
        key_points: [],
        concepts: [],
        pages: [],
        time_map: result.time_map.filter((t) => t.start < 400_000),
        indexed_at: null,
        chunk_count: 0,
        created_at: Date.now(),
      };
      deps.materials.insert(material);
      // Keep the original recording so a citation can seek to its timestamp.
      deps.materials.setAudioPath(material.id, audioPath);
      keepAudio = true;

      ctx.progress(85, "Indexing the transcript");
      const pieces = chunkText(material.content, { maxChars: Number(process.env.CANVAS_CHUNK_CHARS) || 1200 });
      let embeddings: (Float32Array | null)[] = pieces.map(() => null);
      let embedded = 0;
      if (deps.embedder && (await deps.embedder.available().catch(() => false))) {
        try {
          const vectors = await deps.embedder.embed(pieces.map((p) => p.text));
          embeddings = vectors;
          embedded = vectors.length;
        } catch {
          embeddings = pieces.map(() => null);
          embedded = 0;
        }
      }
      deps.chunks.replaceForMaterial(
        ctx.canvasId,
        material.id,
        pieces.map((p, i) => ({
          text: p.text,
          start_char: p.start_char,
          end_char: p.end_char,
          time_ms: timeAt(material.time_map, p.start_char),
          embedding: embeddings[i] ?? null,
          embedding_model: embeddings[i] ? deps.embedder?.model ?? null : null,
        })),
      );
      deps.materials.updateIndexState(material.id, pieces.length);

      return {
        material_id: material.id,
        chars: material.char_count,
        chunks: pieces.length,
        embedded,
        provider: result.provider,
        duration_ms: durationMs,
      };
    } finally {
      // Failed uploads leave nothing behind; a successful one keeps its audio for playback.
      if (!keepAudio) {
        try {
          fs.rmSync(audioPath, { force: true });
        } catch {
          // best effort
        }
      }
    }
  });
}
