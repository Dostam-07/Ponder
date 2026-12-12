import { z } from "zod";
import { BlockCitation } from "./citation.js";
import { LessonBlock } from "./course.js";

/**
 * A remedial mini-lesson (P1.2, part 3).
 *
 * Short, targeted at one missed concept, written only from indexed passages.
 * It lives beside the course rather than inside the plan, so a miss never
 * rewrites the learner's curriculum.
 */
export const RemedialLesson = z.object({
  id: z.string().uuid(),
  canvas_id: z.string().uuid(),
  concept: z.string().min(1).max(80),
  /** The lesson whose checkpoint sent the learner here, when still present. */
  source_lesson_id: z.string().uuid().nullable().default(null),
  blocks: z.array(LessonBlock).min(1).max(8),
  citations: z.array(BlockCitation).max(8).default([]),
  created_at: z.number(),
});
export type RemedialLesson = z.infer<typeof RemedialLesson>;

export const CreateRemedialRequest = z.object({
  lesson_id: z.string().uuid(),
  concept: z.string().min(1).max(80),
});
export type CreateRemedialRequest = z.infer<typeof CreateRemedialRequest>;
