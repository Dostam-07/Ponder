import fs from "node:fs";
import path from "node:path";
import type { AsrSegment } from "./asr.js";

/**
 * Timed transcript parsing.
 *
 * Whisper can emit SRT, plain text or JSON. JSON carries real segment times;
 * SRT carries cue times; plain text carries none. We keep a character→millisecond
 * map so a cited passage can say "12:34" instead of only a character offset.
 */

export type TimeRange = { start: number; end: number; at_ms: number };
export interface TimedTranscript {
  text: string;
  time_map: TimeRange[];
}

function cueMillis(stamp: string): number {
  const m = stamp.trim().match(/(\d+):(\d{2}):(\d{2})[.,](\d{1,3})/);
  if (!m) return 0;
  return Number(m[1]) * 3_600_000 + Number(m[2]) * 60_000 + Number(m[3]) * 1000 + Number(m[4]!.padEnd(3, "0"));
}

/** SRT → readable paragraphs (8 cues each) plus a character→start-time map. */
export function srtToTimed(srt: string): TimedTranscript {
  const cues = srt
    .replace(/\r/g, "")
    .split(/\n{2,}/)
    .flatMap((block) => {
      const lines = block.split("\n");
      const timing = lines.find((line) => line.includes("-->"));
      const text = lines
        .filter((line) => line.trim() && !/^\d+$/.test(line.trim()) && !line.includes("-->"))
        .join(" ")
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!timing || !text) return [];
      return [{ text, at_ms: cueMillis(timing.split("-->")[0] ?? "") }];
    });

  const paragraphs: string[] = [];
  const time_map: TimeRange[] = [];
  let cursor = 0;
  for (let i = 0; i < cues.length; i += 8) {
    const group = cues.slice(i, i + 8);
    const text = group.map((c) => c.text).join(" ");
    if (paragraphs.length > 0) cursor += 2;
    paragraphs.push(text);
    time_map.push({ start: cursor, end: cursor + text.length, at_ms: group[0]!.at_ms });
    cursor += text.length;
  }
  return { text: paragraphs.join("\n\n"), time_map };
}

/** openai-whisper JSON (`segments[].start` in seconds) and whisper.cpp JSON (`offsets.from` in ms). */
export function parseWhisperJson(raw: string): TimedTranscript | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const doc = parsed as {
    segments?: { start?: number; end?: number; text?: string }[];
    transcription?: { text?: string; offsets?: { from?: number; to?: number }; timestamps?: { from?: string } }[];
  };
  const segments: AsrSegment[] = [];
  if (Array.isArray(doc.segments)) {
    for (const seg of doc.segments) {
      const text = (seg.text ?? "").trim();
      if (!text) continue;
      segments.push({ text, start_ms: Math.round((seg.start ?? 0) * 1000), end_ms: Math.round((seg.end ?? 0) * 1000) });
    }
  } else if (Array.isArray(doc.transcription)) {
    for (const seg of doc.transcription) {
      const text = (seg.text ?? "").trim();
      if (!text) continue;
      const from = typeof seg.offsets?.from === "number" ? seg.offsets.from : cueMillis(seg.timestamps?.from ?? "");
      const to = typeof seg.offsets?.to === "number" ? seg.offsets.to : from;
      segments.push({ text, start_ms: from, end_ms: to });
    }
  }
  if (segments.length === 0) return null;

  const time_map: TimeRange[] = [];
  let text = "";
  for (const seg of segments) {
    if (text) text += "\n\n";
    time_map.push({ start: text.length, end: text.length + seg.text.length, at_ms: seg.start_ms });
    text += seg.text;
  }
  return { text, time_map };
}

/** Read whichever transcript sidecar Whisper produced, preferring timed JSON. */
export function readTranscript(dir: string, stem: string): TimedTranscript | null {
  for (const ext of [".json", ".srt", ".txt"]) {
    const file = path.join(dir, stem + ext);
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, "utf8");
    if (ext === ".srt") {
      const timed = srtToTimed(raw);
      if (timed.text) return timed;
    } else if (ext === ".txt") {
      const text = raw.trim();
      if (text) return { text, time_map: [] };
    } else {
      const timed = parseWhisperJson(raw);
      if (timed) return timed;
    }
  }
  return null;
}

/** Start time of the passage that contains `offset` (or the nearest one before it). */
export function timeAt(timeMap: TimeRange[], offset: number): number | null {
  let found: number | null = null;
  for (const range of timeMap) {
    if (range.start > offset) break;
    if (offset <= range.end) return range.at_ms;
    found = range.at_ms;
  }
  return found;
}
