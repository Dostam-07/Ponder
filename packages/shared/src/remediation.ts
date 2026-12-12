import { z } from "zod";
import { Citation } from "./citation.js";

/**
 * Next-best-lesson remediation (P1.2, part 2).
 *
 * A recommendation is only ever made from the learner's own course and
 * mastery rows. When no lesson covers the concept, `target` is null and `note`
 * says so — nothing is suggested just to fill the space.
 */

export const MasterySnapshot = z.object({
  /** Where this concept sits in spaced repetition right now. */
  status: z.enum(["new", "reviewing", "lapsed"]),
  times_reviewed: z.number().int().min(0),
  due_at: z.number().nullable().default(null),
  stability: z.number().min(0).default(0),
});
export type MasterySnapshot = z.infer<typeof MasterySnapshot>;

export const RemediationTarget = z.object({
  lesson_id: z.string().uuid(),
  title: z.string(),
  module_title: z.string(),
  /** Why this lesson is the one to revisit. */
  reason: z.string().min(1).max(240),
  /** Its first cited passage, when it has one. */
  citation: Citation.nullable().default(null),
});
export type RemediationTarget = z.infer<typeof RemediationTarget>;

export const RemediationPlan = z.object({
  concept: z.string(),
  mastery: MasterySnapshot,
  target: RemediationTarget.nullable(),
  /** Always present: explains the recommendation or the lack of one. */
  note: z.string().min(1).max(300),
});
export type RemediationPlan = z.infer<typeof RemediationPlan>;
