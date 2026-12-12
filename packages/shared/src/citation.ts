import { z } from "zod";

/**
 * Citation contract (P1.3).
 *
 * A citation always points at a real indexed passage: a source, its passage
 * number, the character range inside that source and the verbatim sentence the
 * block was written from. Nothing is ever attached without a matching passage.
 */

export const Citation = z.object({
  material_id: z.string().uuid(),
  material_title: z.string(),
  /** Passage row, when the source was indexed. */
  chunk_id: z.string().uuid().nullable().default(null),
  /** Verbatim sentence or line from the passage. */
  quote: z.string().min(1).max(600),
  start_char: z.number().int().min(0),
  end_char: z.number().int().min(0),
  /** PDF page when the source has a page map, otherwise null. */
  page: z.number().int().min(1).nullable().default(null),
  /** Start of the cited passage in a recording, in milliseconds. */
  at_ms: z.number().int().min(0).nullable().default(null),
  /** Human locator, e.g. "page 12" or "passage 3". */
  label: z.string().max(60).default(""),
});
export type Citation = z.infer<typeof Citation>;

/** "12:34" (or "1:02:03" past an hour) for a position inside a recording. */
export function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

export const BlockCitation = z.object({
  block_index: z.number().int().min(0),
  citation: Citation,
});
export type BlockCitation = z.infer<typeof BlockCitation>;

/** Course-level audit of which lesson blocks can be traced to a source. */
export const CitationReportLesson = z.object({
  lesson_id: z.string().uuid(),
  title: z.string(),
  total_blocks: z.number().int(),
  cited_blocks: z.number().int(),
  unsourced_blocks: z.number().int(),
});
export type CitationReportLesson = z.infer<typeof CitationReportLesson>;

export const CitationReport = z.object({
  course_id: z.string().uuid(),
  title: z.string(),
  lessons: z.array(CitationReportLesson),
  totals: z.object({
    blocks: z.number().int(),
    cited: z.number().int(),
    unsourced: z.number().int(),
  }),
  materials: z.array(
    z.object({
      material_id: z.string().uuid(),
      title: z.string(),
      citations: z.number().int(),
    }),
  ),
});
export type CitationReport = z.infer<typeof CitationReport>;
