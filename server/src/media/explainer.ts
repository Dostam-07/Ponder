import fs from "node:fs";
import path from "node:path";
import type { VideoChapter } from "@canvas-learn/shared";
import { ffmpegBin, probeDurationMs, runFfmpeg } from "./ffmpeg.js";

const WIDTH = 1280;
const HEIGHT = 720;
const FPS = 30;
const SCENE_TAIL_MS = 500;

export interface ExplainerSceneInput {
  /** Optional checkpoint attached to this scene; carried through to chapter metadata. */
  check?: { prompt: string; answer: string; concept: string };
  title: string;
  bullets: string[];
  narration: string;
  sourceQuote: string;
  /** WAV file produced by the TTS provider. */
  audioPath: string;
}

export interface ExplainerResult {
  videoPath: string;
  vttPath: string;
  chapters: VideoChapter[];
  durationMs: number;
}

/** Wrap text at word boundaries into at most `maxLines` lines. */
export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) {
      current = next;
      continue;
    }
    if (current) lines.push(current);
    current = word;
    if (lines.length === maxLines) {
      current = "";
      break;
    }
  }
  if (current && lines.length < maxLines) lines.push(current);
  return lines.slice(0, maxLines);
}

export function msToVtt(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const h = Math.floor(clamped / 3_600_000);
  const m = Math.floor((clamped % 3_600_000) / 60_000);
  const s = Math.floor((clamped % 60_000) / 1000);
  const f = clamped % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(f).padStart(3, "0")}`;
}

/** WebVTT captions from the chapter timeline (one cue per scene). */
export function buildVtt(chapters: VideoChapter[]): string {
  const cues = chapters.map((c, i) => {
    const text = c.narration.replace(/\s+/g, " ").trim();
    return `${i + 1}\n${msToVtt(c.start_ms)} --> ${msToVtt(c.end_ms)}\n${text}\n`;
  });
  return `WEBVTT\n\n${cues.join("\n")}`;
}

const FONT_CANDIDATES = [
  "C:/Windows/Fonts/segoeui.ttf",
  "C:/Windows/Fonts/arial.ttf",
  "/System/Library/Fonts/Supplemental/Arial.ttf",
  "/System/Library/Fonts/Helvetica.ttc",
  "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
];

function findFont(): string {
  const fromEnv = process.env.CANVAS_VIDEO_FONT?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const hit = FONT_CANDIDATES.find((p) => fs.existsSync(p));
  if (!hit) throw new Error("No system font was found to render video titles. Set CANVAS_VIDEO_FONT to a .ttf file.");
  return hit;
}

function writeTextFile(dir: string, name: string, lines: string[]): string | null {
  const text = lines.join("\n").trim();
  if (!text) return null;
  fs.writeFileSync(path.join(dir, name), text, "utf8");
  return name;
}

/**
 * Render a deterministic, narrated slide video with ffmpeg.
 *
 * No browser and no generative video model: each scene is the same dark canvas,
 * typography from a system font, optional bullets, and the scene's narration.
 * That keeps output reproducible and free, and makes every frame traceable to
 * the answer the script came from. Captions ship as WebVTT for the player.
 */
export async function renderExplainer(opts: {
  scenes: ExplainerSceneInput[];
  cwd: string;
  outVideo: string;
  outVtt: string;
  onProgress?: (percent: number, stage?: string) => void;
  signal?: AbortSignal;
}): Promise<ExplainerResult> {
  const { scenes, cwd, outVideo, outVtt, onProgress, signal } = opts;
  if (scenes.length === 0) throw new Error("A video needs at least one scene");
  fs.mkdirSync(cwd, { recursive: true });
  fs.copyFileSync(findFont(), path.join(cwd, "font.ttf"));
  writeTextFile(cwd, "brand.txt", ["Ponder"]);

  const segmentsDir = path.join(cwd, "segments");
  fs.mkdirSync(segmentsDir, { recursive: true });
  const listFile = path.join(cwd, "segments.txt");
  const segmentPaths: string[] = [];
  const chapters: VideoChapter[] = [];
  let cursor = 0;

  for (let i = 0; i < scenes.length; i++) {
    if (signal?.aborted) throw new Error("Cancelled");
    const scene = scenes[i]!;
    const audioMs = await probeDurationMs(scene.audioPath);
    if (audioMs <= 0) throw new Error(`Scene ${i + 1} has no readable narration audio`);
    const durationMs = audioMs + SCENE_TAIL_MS;
    const durationSec = (durationMs / 1000).toFixed(2);

    const titleFile = writeTextFile(cwd, `title-${i}.txt`, wrapText(scene.title, 34, 2));
    const bulletsFile = writeTextFile(
      cwd,
      `bullets-${i}.txt`,
      scene.bullets.slice(0, 3).map((b) => shortBullet(b)),
    );

    const filters = [
      `drawbox=x=0:y=0:w=iw:h=ih:color=0x0b1220:t=fill`,
      `drawbox=x=72:y=0:w=6:h=ih:color=0xd9a441:t=fill`,
      `drawtext=fontfile=font.ttf:textfile=brand.txt:fontcolor=0x74808f:fontsize=20:x=112:y=646`,
    ];
    if (titleFile) {
      filters.push(
        `drawtext=fontfile=font.ttf:textfile=${titleFile}:fontcolor=0xf5f2ea:fontsize=52:x=112:y=${bulletsFile ? 170 : 260}:line_spacing=16`,
      );
    }
    if (bulletsFile) {
      filters.push(
        `drawtext=fontfile=font.ttf:textfile=${bulletsFile}:fontcolor=0xb6c0cd:fontsize=29:x=112:y=400:line_spacing=18`,
      );
    }
    filters.push(`fade=t=in:st=0:d=0.25`);
    filters.push(`format=yuv420p`);

    const out = path.join(segmentsDir, `scene-${String(i).padStart(2, "0")}.mp4`);
    await runFfmpeg(
      ffmpegBin(),
      [
        "-y",
        "-f",
        "lavfi",
        "-i",
        `color=c=0x0b1220:s=${WIDTH}x${HEIGHT}:r=${FPS}:d=${durationSec}`,
        "-i",
        scene.audioPath,
        "-vf",
        filters.join(","),
        "-af",
        "apad=pad_dur=0.4",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-r",
        String(FPS),
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        "-t",
        durationSec,
        out,
      ],
      { cwd, signal },
    );
    segmentPaths.push(out);
    chapters.push({
      index: i,
      title: scene.title,
      start_ms: cursor,
      end_ms: cursor + durationMs,
      narration: scene.narration,
      source_quote: scene.sourceQuote,
      citations: [],
    });
    cursor += durationMs;
    onProgress?.(30 + Math.round(((i + 1) / scenes.length) * 55), `Rendering scene ${i + 1} of ${scenes.length}`);
  }

  fs.writeFileSync(listFile, segmentPaths.map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`).join("\n"), "utf8");
  onProgress?.(90, "Finishing video");
  await runFfmpeg(ffmpegBin(), ["-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-movflags", "+faststart", outVideo], {
    cwd,
    signal,
  });

  const actualMs = await probeDurationMs(outVideo);
  if (actualMs > 0 && cursor > 0) {
    // A tiny drift is normal; scale chapters so seeks land on the real timeline.
    const scale = actualMs / cursor;
    if (Math.abs(scale - 1) > 0.02) {
      for (const c of chapters) {
        c.start_ms = Math.round(c.start_ms * scale);
        c.end_ms = Math.round(c.end_ms * scale);
      }
    }
    fs.writeFileSync(outVtt, buildVtt(chapters), "utf8");
    return { videoPath: outVideo, vttPath: outVtt, chapters, durationMs: actualMs };
  }

  fs.writeFileSync(outVtt, buildVtt(chapters), "utf8");
  return { videoPath: outVideo, vttPath: outVtt, chapters, durationMs: cursor };
}

/** Keep a bullet to one readable line; the renderer wraps at 34 characters for titles. */
function shortBullet(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= 58) return `· ${clean}`;
  const cut = clean.slice(0, 57);
  const sp = cut.lastIndexOf(" ");
  return `· ${(sp > 30 ? cut.slice(0, sp) : cut).trim()}…`;
}

