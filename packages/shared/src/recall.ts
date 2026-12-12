import { z } from "zod";

/**
 * Spoken recall session (roadmap P1.5).
 *
 * The plan is built from completed answers in one workspace, ordered by what is
 * due for review. The client speaks the prompt, accepts speech or typing, sends
 * the answer to the existing grader, and writes scoped mastery per round.
 */

export const RecallPrompt = z.object({
  node_id: z.string().uuid(),
  title: z.string(),
  prompt: z.string(),
});
export type RecallPrompt = z.infer<typeof RecallPrompt>;

export const RecallRound = RecallPrompt.extend({
  /** An earlier, shorter answer to insert when the learner's recall is weak. */
  easier: RecallPrompt.nullable().default(null),
});
export type RecallRound = z.infer<typeof RecallRound>;

export const RecallSession = z.object({
  canvas_id: z.string().uuid(),
  rounds: z.array(RecallRound),
  /** Spoken questions are asked in order; easier follow-ups replace the tail. */
  total: z.number().int(),
});
export type RecallSession = z.infer<typeof RecallSession>;

export const RecallSessionRequest = z.object({
  canvas_id: z.string().uuid(),
});
export type RecallSessionResponse = RecallSession;
