import { z } from "zod";

/**
 * Curriculum intelligence (P1.2, part 1).
 *
 * Everything here is derived from rows the learner can inspect: the stored
 * course plan, lesson order and the citations already attached to a lesson.
 * No part of a rationale is generated, so it can never claim a prerequisite or
 * a source that the course does not actually have.
 */

export const LinkedLesson = z.object({
  id: z.string().uuid(),
  title: z.string(),
  module_title: z.string(),
  /** True when this lesson has been marked complete in this workspace. */
  complete: z.boolean().default(false),
});
export type LinkedLesson = z.infer<typeof LinkedLesson>;

export const RationaleEvidence = z.object({
  material_id: z.string().uuid(),
  material_title: z.string(),
  /** Distinct PDF pages this lesson quotes, ascending. Empty when unknown. */
  pages: z.array(z.number().int().min(1)).default([]),
  /** How many teaching blocks are traced to this source. */
  blocks: z.number().int().min(1),
});
export type RationaleEvidence = z.infer<typeof RationaleEvidence>;

/** Access state for one lesson under simple prerequisite gating. */
export const LessonAccess = z.object({
  lesson_id: z.string().uuid(),
  locked: z.boolean(),
  /** Present only when locked: the lesson that must be finished first. */
  blocked_by: LinkedLesson.nullable().default(null),
  /** Why it is locked: the previous lesson is unfinished, or its checks are not passed. */
  reason: z.enum(["previous_incomplete", "mastery"]).nullable().default(null),
  /** Concepts on the blocker's checkpoints that still need a correct/partial answer. */
  missing_concepts: z.array(z.string().min(1).max(80)).max(20).default([]),
  /** Every prerequisite that is not satisfied yet (blocked_by is the first). */
  blockers: z
    .array(
      z.object({
        lesson_id: z.string().uuid(),
        title: z.string(),
        module_title: z.string(),
        reason: z.enum(["previous_incomplete", "mastery"]),
        missing_concepts: z.array(z.string()).max(20).default([]),
      }),
    )
    .max(5)
    .default([]),
});
export type LessonAccess = z.infer<typeof LessonAccess>;

export const CourseAccess = z.object({
  course_id: z.string().uuid(),
  lessons: z.array(LessonAccess),
});
export type CourseAccess = z.infer<typeof CourseAccess>;

export const LessonRationale = z.object({
  lesson_id: z.string().uuid(),
  title: z.string(),
  objective: z.string(),
  /** Ordered, human-readable reasons this lesson is in the course. */
  why: z.array(z.string().min(1).max(240)).max(8),
  prerequisites: z.array(LinkedLesson).max(3),
  unlocks: z.array(LinkedLesson).max(3),
  evidence: z.array(RationaleEvidence).max(12),
  /** True when no teaching block is traced to a source yet. */
  unsourced: z.boolean(),
  /** 1-based position in the course, and the course total. */
  position: z.number().int().min(1),
  total_lessons: z.number().int().min(1),
});
export type LessonRationale = z.infer<typeof LessonRationale>;
