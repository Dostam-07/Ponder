import type { MaterialRepo } from "../db/learningRepos.js";
import type { ChunkRepo, NewChunk } from "../db/chunkRepos.js";
import type { Embedder } from "../embeddings/ollama.js";
import type { JobRunner } from "./runner.js";
import { chunkText, type TextChunk } from "../ingest/chunk.js";
import { timeAt } from "../media/transcript.js";

export const INGEST_MATERIAL_KIND = "ingest_material";

export interface IngestJobDeps {
  materials: MaterialRepo;
  chunks: ChunkRepo;
  embedder?: Embedder;
}

/**
 * Turn a stored source into retrievable passages.
 *
 * Chunks are saved even when no embedding model is installed, so keyword
 * retrieval works out of the box; embeddings are added when Ollama has one.
 * A failed embedding run never discards the extracted text.
 */
export function registerIngestJob(jobs: JobRunner, deps: IngestJobDeps): void {
  jobs.register(INGEST_MATERIAL_KIND, async (ctx) => {
    const materialId = typeof ctx.payload.material_id === "string" ? ctx.payload.material_id : "";
    const material = materialId ? deps.materials.get(materialId) : undefined;
    if (!material || material.canvas_id !== ctx.canvasId) throw new Error("That source is not in this workspace");
    if (!material.content.trim()) throw new Error("This source has no text to index");

    ctx.progress(8, "Splitting the source into passages");
    const maxChars = Number(process.env.CANVAS_CHUNK_CHARS) || 1200;
    // Pages are chunked separately so a citation can name the page a sentence
    // sits on, even when the whole source is shorter than one passage.
    const pieces: (TextChunk & { page: number | null })[] =
      material.pages.length > 0
        ? material.pages.flatMap((pg) =>
            chunkText(material.content.slice(pg.start, pg.end), { maxChars }).map((c) => ({
              ...c,
              start_char: c.start_char + pg.start,
              end_char: c.end_char + pg.start,
              page: pg.page,
            })),
          )
        : chunkText(material.content, { maxChars }).map((c) => ({ ...c, page: null }));
    if (pieces.length === 0) throw new Error("This source produced no passages");

    let embeddings: (Float32Array | null)[] = pieces.map(() => null);
    let embedded = 0;
    let note = "";
    if (deps.embedder) {
      try {
        if (await deps.embedder.available()) {
          const batchSize = 8;
          for (let i = 0; i < pieces.length; i += batchSize) {
            if (ctx.signal.aborted) throw new Error("Cancelled");
            const batch = pieces.slice(i, i + batchSize);
            const vectors = await deps.embedder.embed(batch.map((p) => p.text));
            if (vectors.length !== batch.length) throw new Error("Embedding count mismatch");
            vectors.forEach((v, j) => (embeddings[i + j] = v));
            embedded = Math.min(pieces.length, i + batch.length);
            ctx.progress(10 + Math.round((embedded / pieces.length) * 80), `Embedding passages ${embedded} of ${pieces.length}`);
          }
        } else {
          note = `No "${deps.embedder.model}" model in Ollama: keyword search only.`;
        }
      } catch (err) {
        note = err instanceof Error ? `Embedding stopped: ${err.message}` : "Embedding stopped";
        embeddings = embeddings.map(() => null);
        embedded = 0;
      }
    }

    ctx.progress(92, "Saving passages");
    const rows: NewChunk[] = pieces.map((p, i) => ({
      text: p.text,
      start_char: p.start_char,
      end_char: p.end_char,
      page: p.page,
      time_ms: material.time_map.length > 0 ? timeAt(material.time_map, p.start_char) : null,
      embedding: embeddings[i] ?? null,
      embedding_model: embeddings[i] ? deps.embedder?.model ?? null : null,
    }));
    const count = deps.chunks.replaceForMaterial(ctx.canvasId, material.id, rows);
    deps.materials.updateIndexState(material.id, count);
    return { chunks: count, embedded, mode: embedded > 0 ? "vector" : "lexical", note };
  });
}
