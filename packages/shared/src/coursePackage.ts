import { z } from "zod";

/**
 * Portable course package (P2.1). One ZIP holds a manifest, the course plan with
 * lesson content, the source rows its citations point at, and every media file
 * that belongs to the course. Import is explicit and never overwrites: a course
 * with the same title in the target workspace is skipped, and media paths are
 * rewritten into the target workspace's store.
 */

export const PACKAGE_FORMAT = "ponder-course-package";
export const PACKAGE_VERSION = 1;

export const PackageSource = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  content: z.string(),
  char_count: z.number(),
  summary: z.string().default(""),
  key_points: z.array(z.string()).default([]),
  concepts: z.array(z.string()).default([]),
  pages: z.array(z.object({ page: z.number(), start: z.number(), end: z.number() })).default([]),
  time_map: z.array(z.object({ start: z.number(), end: z.number(), at_ms: z.number() })).default([]),
});
export type PackageSource = z.infer<typeof PackageSource>;

export const PackageLesson = z.object({
  /** original lesson id, used to remap media that references it */
  id: z.string().default(""),
  title: z.string(),
  objective: z.string().default(""),
  est_minutes: z.number().default(3),
  status: z.enum(["planned", "ready"]).default("planned"),
  content: z.unknown().nullable().default(null),
});
export type PackageLesson = z.infer<typeof PackageLesson>;

export const PackageModule = z.object({
  title: z.string(),
  lessons: z.array(PackageLesson).max(24),
});
export type PackageModule = z.infer<typeof PackageModule>;

export const PackageMedia = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  mime: z.string(),
  bytes: z.number(),
  duration_ms: z.number().nullable().default(null),
  meta: z.record(z.unknown()).default({}),
  /** path inside the zip, e.g. media/<id>.mp4 */
  file: z.string(),
});
export type PackageMedia = z.infer<typeof PackageMedia>;

export const CoursePackageManifest = z.object({
  format: z.literal(PACKAGE_FORMAT),
  version: z.literal(PACKAGE_VERSION),
  exported_at: z.string(),
  course: z.object({
    title: z.string().min(1).max(100),
    goal: z.string().max(280).default(""),
    status: z.enum(["draft", "ready"]).default("draft"),
    modules: z.array(PackageModule).min(1).max(6),
  }),
  sources: z.array(PackageSource).max(20).default([]),
  media: z.array(PackageMedia).max(30).default([]),
});
export type CoursePackageManifest = z.infer<typeof CoursePackageManifest>;

export const CoursePackageImport = z.object({
  canvas_id: z.string().uuid(),
  filename: z.string().max(300).default("course.zip"),
  content_base64: z.string().min(1),
});
export type CoursePackageImport = z.infer<typeof CoursePackageImport>;
