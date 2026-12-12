import { z } from "zod";
import { CheckpointCheck } from "./checkpoint.js";
import { BlockCitation } from "./citation.js";

/**
 * Course contract (P0.3/P0.4).
 *
 * A course lives inside ONE workspace. The plan is generated first, reviewed and
 * edited, and only then turned into lessons. Lesson content is a small typed
 * block list so the reader, the video script and future audio all derive from
 * one document instead of three different generations.
 */

export const PlanLesson = z.object({
  title: z.string().min(1).max(80),
  objective: z.string().min(1).max(200),
  est_minutes: z.number().int().min(1).max(15).default(3),
});
export type PlanLesson = z.infer<typeof PlanLesson>;

export const PlanModule = z.object({
  title: z.string().min(1).max(80),
  lessons: z.array(PlanLesson).min(1).max(8),
});
export type PlanModule = z.infer<typeof PlanModule>;

export const CoursePlan = z.object({
  title: z.string().min(1).max(100),
  goal: z.string().min(1).max(280),
  modules: z.array(PlanModule).min(1).max(6),
});
export type CoursePlan = z.infer<typeof CoursePlan>;

export const MAX_COURSE_LESSONS = 24;

export function countPlanLessons(plan: CoursePlan): number {
  return plan.modules.reduce((n, m) => n + m.lessons.length, 0);
}

/** Typed lesson blocks. `source` is always a verbatim excerpt of the grounding. */
export const LessonBlock = z.discriminatedUnion("type", [
  z.object({ type: z.literal("heading"), text: z.string().min(1).max(120) }),
  z.object({ type: z.literal("prose"), text: z.string().min(1).max(1600) }),
  z.object({ type: z.literal("example"), text: z.string().min(1).max(800) }),
  z.object({ type: z.literal("callout"), text: z.string().min(1).max(500) }),
  z.object({ type: z.literal("source"), quote: z.string().min(1).max(400), label: z.string().max(80).default("") }),
  /** A checkpoint the reader answers in their own words at the end of the lesson. */
  CheckpointCheck.extend({ type: z.literal("check") }),
]);
export type LessonBlock = z.infer<typeof LessonBlock>;

export const LessonContent = z.object({
  blocks: z.array(LessonBlock).min(1).max(14),
  /** One citation per teaching block, matched to a real indexed passage. */
  citations: z.array(BlockCitation).max(14).default([]),
});
export type LessonContent = z.infer<typeof LessonContent>;

export const LessonStatus = z.enum(["planned", "generating", "ready", "failed"]);
export type LessonStatus = z.infer<typeof LessonStatus>;

export const LessonProgress = z.object({
  lesson_id: z.string().uuid(),
  read_at: z.number().nullable().default(null),
  completed_at: z.number().nullable().default(null),
  /** The learner opened this lesson past an incomplete prerequisite. */
  unlocked_at: z.number().nullable().default(null),
});
export type LessonProgress = z.infer<typeof LessonProgress>;

export const Lesson = z.object({
  id: z.string().uuid(),
  canvas_id: z.string().uuid(),
  course_id: z.string().uuid(),
  module_id: z.string().uuid(),
  ord: z.number().int(),
  title: z.string(),
  objective: z.string(),
  est_minutes: z.number().int(),
  status: LessonStatus,
  content: LessonContent.nullable(),
  progress: LessonProgress.nullable(),
});
export type Lesson = z.infer<typeof Lesson>;

export const CourseModule = z.object({
  id: z.string().uuid(),
  title: z.string(),
  ord: z.number().int(),
  lessons: z.array(Lesson),
});
export type CourseModule = z.infer<typeof CourseModule>;

export const CourseStatus = z.enum(["draft", "generating", "active", "completed"]);
export type CourseStatus = z.infer<typeof CourseStatus>;

export const Course = z.object({
  id: z.string().uuid(),
  canvas_id: z.string().uuid(),
  title: z.string(),
  goal: z.string(),
  source_id: z.string().uuid().nullable(),
  status: CourseStatus,
  created_at: z.number(),
  updated_at: z.number(),
  modules: z.array(CourseModule),
});
export type Course = z.infer<typeof Course>;

/** List view: counts, no lesson bodies. */
export const CourseSummary = z.object({
  id: z.string().uuid(),
  canvas_id: z.string().uuid(),
  title: z.string(),
  goal: z.string(),
  status: CourseStatus,
  lesson_count: z.number().int(),
  ready_count: z.number().int(),
  completed_count: z.number().int(),
  updated_at: z.number(),
});
export type CourseSummary = z.infer<typeof CourseSummary>;

export const CreateCourseRequest = z.object({
  plan: CoursePlan,
  source_id: z.string().uuid().nullable().optional(),
});
export type CreateCourseRequest = z.infer<typeof CreateCourseRequest>;

export const CoursePlanRequest = z.object({
  topic: z.string().max(300).optional(),
  source_id: z.string().uuid().optional(),
});
export type CoursePlanRequest = z.infer<typeof CoursePlanRequest>;
