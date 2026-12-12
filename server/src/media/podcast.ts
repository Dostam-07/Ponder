import fs from "node:fs";
import path from "node:path";
import type { PodcastChapter, PodcastSpeaker, PodcastTranscriptLine } from "@canvas-learn/shared";
import { ffmpegBin, probeDurationMs, runFfmpeg } from "./ffmpeg.js";
import { msToVtt } from "./explainer.js";

export interface PodcastAssemblyTurn {
  speaker: PodcastSpeaker;
  text: string;
  chapter: string;
  sourceQuote: string;
  /** A WAV file produced by the voice engine for this turn. */
  audioPath: string;
}

export interface PodcastAssemblyResult {
  audioPath: string;
  vttPath: string;
  durationMs: number;
  chapters: PodcastChapter[];
  transcript: PodcastTranscriptLine[];
}

export interface PodcastAssemblyOptions {
  turns: PodcastAssemblyTurn[];
  cwd: string;
  outAudio: string;
  outVtt: string;
  gapMs?: number;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage?: string) => void;
}

/** Escape a path for the ffmpeg concat demuxer. */
function concatLine(file: string): string {
  return `file '${path.resolve(file).replace(/\\/g, "/").replace(/'/g, "'\\''")}'`;
}

/**
 * Assemble per-turn narration into one MP3 with chapter and transcript timings.
 *
 * Every turn is normalised to the same format before concatenation, so a
 * different voice or engine per speaker cannot produce a broken timeline.
 */
export async function assemblePodcast(opts: PodcastAssemblyOptions): Promise<PodcastAssemblyResult> {
  const gapMs = opts.gapMs ?? 350;
  const turns = opts.turns;
  if (turns.length === 0) throw new Error("The episode has no turns");

  const norm: string[] = [];
  for (let i = 0; i < turns.length; i++) {
    if (opts.signal?.aborted) throw new Error("Cancelled");
    const out = path.join(opts.cwd, `norm-${i}.wav`);
    await runFfmpeg(
      ffmpegBin(),
      ["-y", "-i", turns[i]!.audioPath, "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", out],
      { signal: opts.signal },
    );
    norm.push(out);
    opts.onProgress?.(Math.round(((i + 1) / turns.length) * 60), `Preparing turn ${i + 1} of ${turns.length}`);
  }

  const silencePath = path.join(opts.cwd, "gap.wav");
  await runFfmpeg(ffmpegBin(), ["-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", String(gapMs / 1000), "-c:a", "pcm_s16le", silencePath], {
    signal: opts.signal,
  });

  const listPath = path.join(opts.cwd, "episode.txt");
  const lines: string[] = [];
  for (let i = 0; i < norm.length; i++) {
    if (i > 0) lines.push(concatLine(silencePath));
    lines.push(concatLine(norm[i]!));
  }
  fs.writeFileSync(listPath, `${lines.join("\n")}\n`, "utf8");

  opts.onProgress?.(70, "Mixing the episode");
  await runFfmpeg(
    ffmpegBin(),
    ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c:a", "libmp3lame", "-b:a", "96k", "-ar", "44100", "-ac", "1", opts.outAudio],
    { signal: opts.signal },
  );

  // The real timeline comes from the measured audio, not from estimated words.
  const durations: number[] = [];
  for (const file of norm) durations.push(await probeDurationMs(file));

  const transcript: PodcastTranscriptLine[] = [];
  const chapters: PodcastChapter[] = [];
  let cursor = 0;
  for (let i = 0; i < turns.length; i++) {
    const turn = turns[i]!;
    const start = cursor;
    const end = start + Math.max(0, durations[i] ?? 0);
    transcript.push({ speaker: turn.speaker, text: turn.text, start_ms: start, end_ms: end });
    const last = chapters.at(-1);
    if (!last || last.title !== turn.chapter) {
      chapters.push({ index: chapters.length, title: turn.chapter, start_ms: start, end_ms: end, source_quote: turn.sourceQuote });
    } else {
      last.end_ms = end;
    }
    cursor = end + gapMs;
  }

  const total = await probeDurationMs(opts.outAudio);
  const durationMs = total > 0 ? total : Math.max(0, cursor - gapMs);
  if (durationMs > 0 && durationMs > cursor) {
    // The encoder's tail belongs to the last chapter/line so a seek to the end works.
    const lastChapter = chapters.at(-1);
    if (lastChapter) lastChapter.end_ms = durationMs;
    const lastLine = transcript.at(-1);
    if (lastLine) lastLine.end_ms = durationMs;
  }

  const cues = transcript.map(
    (t, i) => `${i + 1}\n${msToVtt(t.start_ms)} --> ${msToVtt(t.end_ms)}\n${t.speaker === "host" ? "Host" : "Guest"}: ${t.text}\n`,
  );
  fs.writeFileSync(opts.outVtt, `WEBVTT\n\n${cues.join("\n")}`, "utf8");
  opts.onProgress?.(95, "Finishing the episode");

  return { audioPath: opts.outAudio, vttPath: opts.outVtt, durationMs, chapters, transcript };
}
