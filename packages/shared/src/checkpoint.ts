import { z } from "zod";

/**
 * Checkpoints (P1.1 remainder).
 *
 * A short question tied to one moment of a video chapter or one lesson. The
 * learner answers in their own words; grading returns a verdict plus feedback and
 * writes spaced-repetition mastery for the concept, so watching or reading turns
 * into something the review queue can act on.
 */

export const CheckpointCheck = z.object({
  prompt: z.string().min(1).max(400),
  /** The expected answer, kept server-side and never sent before grading. */
  answer: z.string().min(1).max(800),
  /** Short label used for spaced repetition, e.g. "chlorophyll". */
  concept: z.string().min(1).max(80),
});
export type CheckpointCheck = z.infer<typeof CheckpointCheck>;

export const CheckpointSource = z.enum(["video", "lesson"]);
export type CheckpointSource = z.infer<typeof CheckpointSource>;

export const CheckpointVerdict = z.enum(["correct", "partial", "incorrect"]);
export type CheckpointVerdict = z.infer<typeof CheckpointVerdict>;

export const CheckpointAttempt = z.object({
  id: z.string().uuid(),
  canvas_id: z.string().uuid(),
  source_kind: CheckpointSource,
  source_id: z.string().uuid(),
  /** Chapter index for a video, checkpoint-block index for a lesson. */
  ord: z.number().int(),
  concept: z.string(),
  prompt: z.string(),
  answer: z.string(),
  verdict: CheckpointVerdict,
  score: z.number(),
  feedback: z.string(),
  created_at: z.number(),
});
export type CheckpointAttempt = z.infer<typeof CheckpointAttempt>;

/** Only an answer is sent: the server finds the question it belongs to. */
export const GradeCheckpointRequest = z.object({
  canvas_id: z.string().uuid(),
  source_kind: CheckpointSource,
  source_id: z.string().uuid(),
  ord: z.number().int().min(0).max(50),
  answer: z.string().min(2).max(2000),
});
export type GradeCheckpointRequest = z.infer<typeof GradeCheckpointRequest>;

export const GradeCheckpointResponse = z.object({
  attempt: CheckpointAttempt,
  mastery: z.object({
    concept: z.string(),
    due_at: z.number(),
    times_reviewed: z.number(),
  }),
});
export type GradeCheckpointResponse = z.infer<typeof GradeCheckpointResponse>;
