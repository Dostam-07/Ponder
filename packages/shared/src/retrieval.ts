import { z } from "zod";

/**
 * Retrieval contract (P0.5).
 *
 * Grounding used to be "the first 9–12k characters of whatever is in the tab".
 * Retrieval replaces that: a query picks the passages that actually support the
 * lesson or answer, always inside ONE workspace.
 */

export const RetrievalMode = z.enum(["vector", "lexical"]);
export type RetrievalMode = z.infer<typeof RetrievalMode>;

export const RetrievedChunk = z.object({
  chunk_id: z.string().uuid(),
  material_id: z.string().uuid(),
  material_title: z.string(),
  ord: z.number().int(),
  text: z.string(),
  /** cosine similarity for vector mode, normalised lexical score for lexical mode */
  score: z.number(),
  start_char: z.number().int(),
  end_char: z.number().int(),
  /** Page number when the source is a PDF with a page map. */
  page: z.number().int().nullable().default(null),
  /** Start of the passage in a recording, in milliseconds. */
  at_ms: z.number().int().nullable().default(null),
});
export type RetrievedChunk = z.infer<typeof RetrievedChunk>;

export const RetrievalResult = z.object({
  mode: RetrievalMode,
  /** Why vector mode was or was not used, in one sentence for the UI. */
  note: z.string().default(""),
  chunks: z.array(RetrievedChunk),
});
export type RetrievalResult = z.infer<typeof RetrievalResult>;

/** Body-free metadata for a source's index state. */
export const MaterialIndexState = z.object({
  material_id: z.string().uuid(),
  chunk_count: z.number().int(),
  indexed_at: z.number().nullable(),
  embedded_chunks: z.number().int(),
});
export type MaterialIndexState = z.infer<typeof MaterialIndexState>;
