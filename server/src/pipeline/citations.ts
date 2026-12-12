import type { BlockCitation, Citation, LessonBlock, RetrievedChunk } from "@canvas-learn/shared";
import { formatTimestamp } from "@canvas-learn/shared";

const STOP = new Set(
  "a an the and or but if then than this that these those of in on at to for from by with without over under into about as is are was were be been being it its their there here we you i he she they them our your not no do does did done have has had can could should would may might will just also very more most much many some any each other such only own same so too".split(
    " ",
  ),
);

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s'-]/g, " ")
      .split(/\s+/)
      .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
      .filter((w) => w.length > 4 && !STOP.has(w)),
  );
}

interface Sentence {
  text: string;
  start: number;
  end: number;
}

/** Sentences of a passage with offsets inside that passage. */
function sentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  for (const m of text.matchAll(/[^.!?]+[.!?]+["')\]]*\s*|\S[^.!?]*$/g)) {
    const raw = m[0] ?? "";
    if (!raw.trim()) continue;
    const start = m.index ?? 0;
    out.push({ text: raw.trim(), start, end: start + raw.length });
  }
  return out;
}

function rankedSentences(text: string, chunk: RetrievedChunk): { quote: string; start: number; end: number; score: number }[] {
  const wanted = tokens(text);
  if (wanted.size === 0) return [];
  const out: { quote: string; start: number; end: number; score: number }[] = [];
  for (const s of sentences(chunk.text)) {
    const have = [...tokens(s.text)];
    let hits = 0;
    for (const w of have) if (wanted.has(w)) hits++;
    if (hits === 0) continue;
    out.push({ quote: s.text.slice(0, 600), start: chunk.start_char + s.start, end: chunk.start_char + s.end, score: hits / Math.sqrt(wanted.size) });
  }
  return out.sort((a, b) => b.score - a.score);
}

function citationOf(chunk: RetrievedChunk, match: { quote: string; start: number; end: number }): Citation {
  return {
    material_id: chunk.material_id,
    material_title: chunk.material_title,
    chunk_id: chunk.chunk_id,
    quote: match.quote,
    start_char: match.start,
    end_char: match.end,
    page: chunk.page ?? null,
    at_ms: chunk.at_ms ?? null,
    label: chunk.page
      ? `page ${chunk.page}`
      : chunk.at_ms != null
        ? formatTimestamp(chunk.at_ms)
        : `passage ${chunk.ord + 1}`,
  };
}

/** The text a teaching block contributes (source quotes included). */
function blockText(block: LessonBlock): string {
  if (block.type === "source") return block.quote;
  if (block.type === "check") return block.prompt;
  return block.text;
}

/**
 * Attach each teaching block to the indexed passage that supports it.
 *
 * A block only gets a citation when a real sentence in a real passage shares
 * enough distinctive words with it. Blocks with no support stay uncited, which is
 * exactly what the citation report needs to show.
 */
export function attributeBlocks(blocks: LessonBlock[], chunks: RetrievedChunk[]): BlockCitation[] {
  if (chunks.length === 0) return [];
  const out: BlockCitation[] = [];
  const used = new Set<string>();
  blocks.forEach((block, index) => {
    const text = blockText(block);
    if (!text.trim()) return;
    const wanted = tokens(text);
    if (wanted.size < 2) return;

    let best: { chunk: RetrievedChunk; match: { quote: string; start: number; end: number }; score: number } | null = null;
    for (const chunk of chunks) {
      for (const candidate of rankedSentences(text, chunk).slice(0, 12)) {
        // Reusing the exact sentence another block already cites is a last resort:
        // five blocks pointing at one line reads like boilerplate, not evidence.
        const score = candidate.score - (used.has(candidate.quote) ? 0.6 : 0);
        if (!best || score > best.score) best = { chunk, match: candidate, score };
      }
    }
    // Two shared distinctive words is the floor: one is usually a coincidence.
    if (best && best.score >= 0.9) {
      used.add(best.match.quote);
      out.push({ block_index: index, citation: citationOf(best.chunk, best.match) });
    }
  });
  return out;
}

/** Best citation for a free quote (used when a video scene is drawn from a lesson block). */
export function citationForQuote(quote: string, citations: { quote: string; citation: Citation }[]): Citation | null {
  const wanted = tokens(quote);
  if (wanted.size === 0) return null;
  let best: { citation: Citation; score: number } | null = null;
  for (const c of citations) {
    let hits = 0;
    for (const w of tokens(c.quote)) if (wanted.has(w)) hits++;
    const score = hits / Math.sqrt(wanted.size);
    if (!best || score > best.score) best = { citation: c.citation, score };
  }
  return best && best.score >= 0.9 ? best.citation : null;
}
