import { z } from "zod";

/**
 * Podcast contract (P0.6).
 *
 * Two speakers discuss one source. The script is written from the source, each
 * chapter keeps a verbatim passage, and the transcript is stored with timings so
 * the player can let a learner ask about any line.
 */

export const PodcastSpeaker = z.enum(["host", "guest"]);
export type PodcastSpeaker = z.infer<typeof PodcastSpeaker>;

export const PodcastTurn = z.object({
  speaker: PodcastSpeaker,
  /** Chapter this turn belongs to. Turns with the same chapter are grouped. */
  chapter: z.string().min(1).max(80),
  text: z.string().min(1).max(700),
  /** Verbatim passage from the source; required on the first turn of a chapter. */
  source_quote: z.string().max(400).optional(),
});
export type PodcastTurn = z.infer<typeof PodcastTurn>;

export const PodcastScript = z.object({
  title: z.string().min(1).max(100),
  turns: z.array(PodcastTurn).min(6).max(24),
});
export type PodcastScript = z.infer<typeof PodcastScript>;

export const PodcastTranscriptLine = z.object({
  speaker: PodcastSpeaker,
  text: z.string(),
  start_ms: z.number().int(),
  end_ms: z.number().int(),
});
export type PodcastTranscriptLine = z.infer<typeof PodcastTranscriptLine>;

export const PodcastChapter = z.object({
  index: z.number().int(),
  title: z.string(),
  start_ms: z.number().int(),
  end_ms: z.number().int(),
  source_quote: z.string().default(""),
});
export type PodcastChapter = z.infer<typeof PodcastChapter>;

export const CreatePodcastRequest = z
  .object({
    /** A completed answer, or... */
    node_id: z.string().uuid().optional(),
    /** ...a ready lesson. Exactly one. */
    lesson_id: z.string().uuid().optional(),
    focus: z.string().max(200).optional(),
  })
  .refine((v) => Boolean(v.node_id) !== Boolean(v.lesson_id), {
    message: "Provide exactly one of node_id or lesson_id",
  });
export type CreatePodcastRequest = z.infer<typeof CreatePodcastRequest>;
