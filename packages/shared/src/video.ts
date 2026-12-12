import { z } from "zod";
import { CheckpointCheck } from "./checkpoint.js";
import { Citation } from "./citation.js";

/**
 * Explainer video contract (P0.7 v1).
 *
 * A video is derived from ONE answer inside ONE workspace. The script is a small
 * number of scenes; each scene has narration (spoken), a headline, up to three
 * on-screen bullets and the verbatim passage of the answer it came from. The
 * passage is what makes in-video questioning grounded: asking about a moment in
 * the video sends that scene's source text as context.
 */

export const VideoScene = z.object({
  /** Short slide title, <= 60 chars. */
  title: z.string().min(1).max(60),
  /** Spoken narration, 1-3 sentences. */
  narration: z.string().min(1).max(600),
  /** On-screen supporting lines, <= 3. */
  bullets: z.array(z.string().min(1).max(90)).max(3).default([]),
  /** VERBATIM excerpt of this workspace's answer that the scene is based on. */
  source_quote: z.string().min(1).max(400),
  /** One short question for this scene. Optional: a missing check simply means no pause. */
  check: CheckpointCheck.optional(),
});
export type VideoScene = z.infer<typeof VideoScene>;

export const VideoScript = z.object({
  title: z.string().min(1).max(100),
  scenes: z.array(VideoScene).min(3).max(6),
});
export type VideoScript = z.infer<typeof VideoScript>;

/** Chapter timing recorded after rendering (milliseconds, from video start). */
export const VideoChapter = z.object({
  index: z.number().int().min(0),
  title: z.string(),
  start_ms: z.number().int().min(0),
  end_ms: z.number().int().min(0),
  narration: z.string(),
  source_quote: z.string(),
  check: CheckpointCheck.optional(),
  /** Passages this chapter was built from (lesson videos only; answer videos have none). */
  citations: z.array(Citation).default([]),
});
export type VideoChapter = z.infer<typeof VideoChapter>;

export const CreateVideoRequest = z
  .object({
    /** The completed answer this video explains. Must belong to the same workspace. */
    node_id: z.string().uuid().optional(),
    /** Or a ready lesson; a lesson video is built from the lesson's own blocks. */
    lesson_id: z.string().uuid().optional(),
    /** Optional learner-selected focus, e.g. "keep it to the intuition". */
    focus: z.string().max(200).optional(),
  })
  .refine((v) => Boolean(v.node_id) !== Boolean(v.lesson_id), {
    message: "Provide exactly one of node_id or lesson_id",
  });
export type CreateVideoRequest = z.infer<typeof CreateVideoRequest>;
