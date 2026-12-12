export interface TextChunk {
  text: string;
  start_char: number;
  end_char: number;
}

export interface ChunkOptions {
  /** Upper bound for one passage; roughly 250–300 words. */
  maxChars?: number;
  /** Do not merge a final fragment shorter than this into its own chunk. */
  minChars?: number;
}

interface Segment {
  start: number;
  end: number;
}

export function splitSentences(text: string, start = 0, end = text.length): Segment[] {
  const slice = text.slice(start, end);
  const out: Segment[] = [];
  const re = /[^.!?]+[.!?]+["')\]]*\s*|\S[^.!?]*$/g;
  for (const m of slice.matchAll(re)) {
    if (!m[0]?.trim()) continue;
    const at = start + (m.index ?? 0);
    out.push({ start: at, end: at + m[0].length });
  }
  return out.length > 0 ? out : [{ start, end }];
}

/** Paragraphs (blank-line separated), falling back to lines and then sentences. */
function segments(text: string, maxChars: number): Segment[] {
  const out: Segment[] = [];
  const para = /[^\n](?:[\s\S]*?)(?=\n{2,}|$)/g;
  for (const m of text.matchAll(para)) {
    if (!m[0].trim()) continue;
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (end - start <= maxChars * 1.25) out.push({ start, end });
    else out.push(...splitSentences(text, start, end));
  }
  return out;
}

/**
 * Split a source into passages that can be retrieved and quoted.
 *
 * Passages are exact slices of the stored content (offsets included), so a
 * citation points at real text and never at a re-wrapped copy of it.
 */
export function chunkText(text: string, options: ChunkOptions = {}): TextChunk[] {
  const maxChars = Math.max(300, options.maxChars ?? 1200);
  const minChars = Math.max(0, Math.min(options.minChars ?? 120, maxChars));
  if (text.trim().length <= maxChars) {
    return text.trim() ? [{ text: text.trim(), start_char: 0, end_char: text.length }] : [];
  }

  const chunks: TextChunk[] = [];
  let current: { start: number; end: number } | null = null;

  for (const seg of segments(text, maxChars)) {
    if (!current) {
      current = { ...seg };
      continue;
    }
    const combined = seg.end - current.start;
    if (combined > maxChars && current.end - current.start >= minChars) {
      chunks.push({ text: text.slice(current.start, current.end).trim(), start_char: current.start, end_char: current.end });
      current = { ...seg };
    } else if (combined > maxChars * 1.6) {
      // A single huge paragraph: hard split at a word boundary near the limit.
      let cursor = current.start;
      while (cursor < seg.end) {
        let cut = Math.min(seg.end, cursor + maxChars);
        if (cut < seg.end) {
          const space = text.lastIndexOf(" ", cut);
          if (space > cursor + maxChars * 0.5) cut = space;
        }
        chunks.push({ text: text.slice(cursor, cut).trim(), start_char: cursor, end_char: cut });
        cursor = cut;
      }
      current = null;
    } else {
      current.end = seg.end;
    }
  }
  if (current) {
    chunks.push({ text: text.slice(current.start, current.end).trim(), start_char: current.start, end_char: current.end });
  }
  return chunks.filter((c) => c.text.length > 0);
}
