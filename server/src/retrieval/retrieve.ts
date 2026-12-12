import type { RetrievalMode, RetrievalResult, RetrievedChunk } from "@canvas-learn/shared";
import { decodeEmbedding, type ChunkRepo, type ChunkWithSource } from "../db/chunkRepos.js";
import type { Embedder } from "../embeddings/ollama.js";

const STOPWORDS = new Set(
  ("a an the and or but if then than that this these those of in on at to for from by with without over under into about as is are was were be been being it its their there here we you i he she they them our your not no do does did done have has had can could should would may might will just also very more most much many some any each other such only own same so too s t".split(
    " ",
  )),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^['-]+|['-]+$/g, ""))
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

export function cosine(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! * a[i]!;
    nb += b[i]! * b[i]!;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

interface Scored {
  row: ChunkWithSource;
  score: number;
}

/** Plain lexical ranking (tf·idf, length-normalised). Deterministic, no model needed. */
export function rankLexical(query: string, rows: ChunkWithSource[], k: number): Scored[] {
  const queryTokens = [...new Set(tokenize(query))];
  if (queryTokens.length === 0) return [];
  const tokenised = rows.map((r) => tokenize(r.text));
  const df = new Map<string, number>();
  for (const tokens of tokenised) {
    for (const t of new Set(tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const N = Math.max(rows.length, 1);
  const scored: Scored[] = rows.map((row, i) => {
    const tokens = tokenised[i]!;
    const counts = new Map<string, number>();
    for (const t of tokens) counts.set(t, (counts.get(t) ?? 0) + 1);
    let score = 0;
    for (const q of queryTokens) {
      const tf = counts.get(q) ?? 0;
      if (tf === 0) continue;
      const idf = Math.log(1 + N / (1 + (df.get(q) ?? 0)));
      score += (1 + Math.log(tf)) * idf;
    }
    const norm = Math.sqrt(Math.max(tokens.length, 1));
    return { row, score: score / norm };
  });
  return scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score).slice(0, Math.max(k * 3, k));
}

/** Keep the best passages but stop one long document from crowding out the rest. */
export function diversify(scored: Scored[], k: number, perMaterial = 3): Scored[] {
  const out: Scored[] = [];
  const used = new Map<string, number>();
  for (const s of scored) {
    if (out.length >= k) break;
    const n = used.get(s.row.material_id) ?? 0;
    if (n >= perMaterial) continue;
    used.set(s.row.material_id, n + 1);
    out.push(s);
  }
  return out;
}

export function toRetrieved(scored: Scored[], mode: RetrievalMode): RetrievedChunk[] {
  return scored.map((s) => ({
    chunk_id: s.row.id,
    material_id: s.row.material_id,
    material_title: s.row.material_title,
    ord: s.row.ord,
    text: s.row.text,
    score: Math.round(s.score * 10_000) / 10_000,
    start_char: s.row.start_char,
    end_char: s.row.end_char,
    page: s.row.page ?? null,
    at_ms: s.row.time_ms ?? null,
  }));
}

export interface RetrievalDeps {
  chunks: ChunkRepo;
  embedder?: Embedder;
}

export interface RetrieveOptions {
  canvasId: string;
  query: string;
  k?: number;
  /** Hard cap on returned text, so callers keep their prompt budget. */
  budgetChars?: number;
  materialId?: string;
  /** "lexical" skips embeddings entirely (used by tests and by the UI toggle). */
  mode?: "auto" | "lexical";
}

/**
 * Retrieve passages for a query inside ONE workspace.
 *
 * Vector search is used only when an embedding model is actually installed and
 * this workspace has embedded passages; otherwise the same call degrades to
 * lexical ranking and reports that mode, so grounding never silently pretends
 * to be semantic.
 */
export async function retrieve(deps: RetrievalDeps, opts: RetrieveOptions): Promise<RetrievalResult> {
  const k = Math.max(1, Math.min(opts.k ?? 6, 20));
  const budget = Math.max(0, opts.budgetChars ?? 6000);
  const all = deps.chunks.listForCanvas(opts.canvasId);
  const rows = opts.materialId ? all.filter((r) => r.material_id === opts.materialId) : all;
  if (rows.length === 0) {
    return { mode: "lexical", note: "This workspace has no indexed passages yet.", chunks: [] };
  }
  if (!opts.query.trim()) {
    return { mode: "lexical", note: "No query: nothing to retrieve.", chunks: [] };
  }

  let result: Scored[] | null = null;
  let mode: RetrievalMode = "lexical";
  let note = "";

  const embedded = rows.filter((r) => r.embedding && r.dims && r.dims > 0);
  if (opts.mode !== "lexical" && deps.embedder && embedded.length > 0) {
    try {
      if (await deps.embedder.available()) {
        const [q] = await deps.embedder.embed([opts.query]);
        if (q && q.length > 0) {
          const scored = embedded
            .map((row) => ({ row, score: cosine(q, decodeEmbedding(row.embedding!)) }))
            .filter((s) => s.score > 0)
            .sort((a, b) => b.score - a.score);
          result = scored;
          mode = "vector";
          const missing = rows.length - embedded.length;
          note = missing > 0 ? `Vector search over ${embedded.length} of ${rows.length} passages; ${missing} were not embedded.` : "";
        }
      }
    } catch {
      note = "Embedding model unavailable for this query; used keyword search instead.";
    }
  }

  if (!result) {
    result = rankLexical(opts.query, rows, k);
    if (mode === "lexical" && !note) {
      note = embedded.length === 0 ? "Keyword search: no passages are embedded yet." : "Keyword search.";
    }
  }

  const picked = diversify(result, k);
  const chunks: RetrievedChunk[] = [];
  let used = 0;
  for (const c of toRetrieved(picked, mode)) {
    if (used + c.text.length > budget) break;
    used += c.text.length;
    chunks.push(c);
  }
  return { mode, note, chunks };
}

/** Format passages for a prompt, with a source label so a quote can be traced. */
export function chunksToGrounding(chunks: RetrievedChunk[], budget = 8000): string {
  const parts: string[] = [];
  let used = 0;
  for (const c of chunks) {
    const block = `[${c.material_title} · passage ${c.ord + 1}]\n${c.text}`;
    if (used + block.length > budget) break;
    used += block.length;
    parts.push(block);
  }
  return parts.join("\n\n");
}
