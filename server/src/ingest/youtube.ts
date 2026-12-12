import { decodeEntities } from "./extract.js";

/**
 * YouTube transcripts, without a key or a dependency.
 *
 * We read the watch page's player response for its caption tracks and fetch the
 * timed-text URL the page itself exposes. When a video has no captions (or the
 * page changes shape) this fails with a clear reason instead of storing an empty
 * "source" the learner would later be told came from a video.
 */

export function youtubeId(url: string): string | null {
  const u = url.trim();
  const patterns = [
    /(?:youtube\.com\/watch\?(?:.*&)?v=)([A-Za-z0-9_-]{6,})/,
    /youtu\.be\/([A-Za-z0-9_-]{6,})/,
    /youtube\.com\/shorts\/([A-Za-z0-9_-]{6,})/,
    /youtube\.com\/embed\/([A-Za-z0-9_-]{6,})/,
    /youtube\.com\/live\/([A-Za-z0-9_-]{6,})/,
  ];
  for (const re of patterns) {
    const m = u.match(re);
    if (m) return m[1]!;
  }
  return null;
}

interface CaptionTrack {
  baseUrl: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string };
}

/** Slice a JSON array/object that starts at or after `from`, respecting strings. */
function sliceJson(text: string, from: number): string | null {
  let start = -1;
  for (let i = from; i < text.length; i++) {
    if (text[i] === "[" || text[i] === "{") {
      start = i;
      break;
    }
  }
  if (start < 0) return null;
  const open = text[start];
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function unescapeUrl(url: string): string {
  return url.replace(/\\u0026/g, "&").replace(/\\\//g, "/").replace(/\\"/g, '"');
}

export function pickCaptionTrack(tracks: CaptionTrack[]): CaptionTrack | null {
  if (tracks.length === 0) return null;
  const english = tracks.filter((t) => (t.languageCode ?? "").toLowerCase().startsWith("en"));
  const pool = english.length > 0 ? english : tracks;
  return pool.find((t) => t.kind !== "asr") ?? pool[0] ?? null;
}

function tidyTranscript(raw: string): string {
  return decodeEntities(raw)
    .replace(/<[^>]+>/g, " ")
    .replace(/\[(Music|Applause|Laughter)\]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function json3ToText(body: string): string {
  const parsed = JSON.parse(body) as { events?: { segs?: { utf8?: string }[] }[] };
  return tidyTranscript(
    (parsed.events ?? [])
      .map((e) => (e.segs ?? []).map((s) => s.utf8 ?? "").join(""))
      .join(" ")
      .replace(/\n+/g, " "),
  );
}

function xmlToText(body: string): string {
  const parts = [...body.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map((m) => m[1] ?? "");
  return tidyTranscript(parts.join(" "));
}

export async function youtubeToText(url: string): Promise<{ title: string; text: string }> {
  const id = youtubeId(url);
  if (!id) throw new Error("That does not look like a YouTube link");
  const pageUrl = `https://www.youtube.com/watch?v=${id}&hl=en&bpctr=9999999999`;
  const res = await fetch(pageUrl, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36",
      "Accept-Language": "en-US,en;q=0.9",
    },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`YouTube returned HTTP ${res.status}`);
  const html = await res.text();

  const title =
    html.match(/<meta\s+name="title"\s+content="([^"]*)"/i)?.[1] ??
    html.match(/"videoDetails":\{[\s\S]*?"title":"((?:[^"\\]|\\.)*)"/)?.[1] ??
    `YouTube ${id}`;

  const at = html.search(/"captionTracks":/);
  const rawTracks = at >= 0 ? sliceJson(html, at) : null;
  let tracks: CaptionTrack[] = [];
  if (rawTracks) {
    try {
      tracks = JSON.parse(rawTracks) as CaptionTrack[];
    } catch {
      tracks = [];
    }
  }
  const track = pickCaptionTrack(tracks);
  if (!track) {
    throw new Error("This video has no captions, so there is no text to study. Try a video with subtitles, or paste a transcript.");
  }

  const base = unescapeUrl(track.baseUrl);
  for (const suffix of ["&fmt=json3", ""]) {
    try {
      const capRes = await fetch(base + suffix, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!capRes.ok) continue;
      const body = await capRes.text();
      const text = body.trimStart().startsWith("{") ? json3ToText(body) : xmlToText(body);
      if (text.length > 40) {
        return { title: decodeEntities(title).slice(0, 160), text };
      }
    } catch {
      // try the next caption format
    }
  }
  throw new Error(
    "YouTube did not send this video's captions to a local app (that is now common). Open the video, choose “Show transcript”, and paste it into a text source instead.",
  );
}
