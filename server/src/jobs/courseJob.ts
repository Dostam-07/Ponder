import type { Course, Lesson, RetrievedChunk } from "@canvas-learn/shared";
import type { ModelRouter } from "../llm/router.js";
import type { NodeRepo } from "../db/repos.js";
import type { CourseRepo } from "../db/courseRepos.js";
import type { MaterialRepo } from "../db/learningRepos.js";
import type { ChunkRepo } from "../db/chunkRepos.js";
import type { Embedder } from "../embeddings/ollama.js";
import type { JobRunner } from "./runner.js";
import { retrieve, chunksToGrounding } from "../retrieval/retrieve.js";
import { attributeBlocks } from "../pipeline/citations.js";
import { ContentLanguage, DEFAULT_CONTENT_LANGUAGE, languageDirective } from "@canvas-learn/shared";
import {
  LESSON_SYSTEM,
  lessonPrompt,
  prepareLessonContent,
} from "../pipeline/courseContent.js";

export const COURSE_GENERATE_KIND = "generate_course";
export const LESSON_GENERATE_KIND = "generate_lesson";

export interface CourseJobDeps {
  router: ModelRouter;
  courses: CourseRepo;
  materials: MaterialRepo;
  nodes: NodeRepo;
  chunks?: ChunkRepo;
  embedder?: Embedder;
}

/**
 * The material a course is built from: its attached source when there is one,
 * otherwise the workspace's own completed answers. Always truncated so a long
 * document cannot silently blow a local model's context.
 */
export interface CourseGrounding {
  text: string;
  /** Passages behind the text, so lesson blocks can be cited to them. */
  chunks: RetrievedChunk[];
}

export async function buildCourseGrounding(
  canvasId: string,
  sourceId: string | null,
  deps: Pick<CourseJobDeps, "materials" | "nodes"> & { chunks?: ChunkRepo; embedder?: Embedder },
  query?: string,
): Promise<CourseGrounding> {
  // Retrieval first: only passages that match the lesson, not the first 12k characters.
  if (deps.chunks && query?.trim()) {
    try {
      const found = await retrieve(
        { chunks: deps.chunks, embedder: deps.embedder },
        { canvasId, query, k: 8, budgetChars: 8000, materialId: sourceId ?? undefined },
      );
      if (found.chunks.length > 0) return { text: chunksToGrounding(found.chunks, 8000), chunks: found.chunks };
    } catch {
      // a retrieval failure must not block writing; fall back to stored text
    }
  }
  if (sourceId) {
    const material = deps.materials.get(sourceId);
    if (material && material.canvas_id === canvasId) {
      return { text: `${material.title}\n\n${material.content.slice(0, 12_000)}`, chunks: [] };
    }
  }
  // Plain prose only: labels like "Q:" leak into quotations and read badly in a lesson.
  const answers = deps.nodes
    .listByCanvas(canvasId)
    .filter((n) => n.status === "complete" && n.answer_text.trim())
    .sort((a, b) => a.created_at - b.created_at)
    .map((n) => n.answer_text.replace(/\[\[|\]\]/g, "").trim())
    .join("\n\n");
  return { text: answers.slice(0, 12_000), chunks: [] };
}

async function generateLessonContent(
  deps: CourseJobDeps,
  course: Course,
  lesson: Lesson,
  moduleTitle: string,
  grounding: CourseGrounding,
  signal: AbortSignal,
  language: ContentLanguage = DEFAULT_CONTENT_LANGUAGE,
) {
  const raw = await deps.router.generateJsonWithRetry("quality", {
    system: LESSON_SYSTEM,
    prompt: lessonPrompt({
      courseTitle: course.title,
      goal: course.goal,
      moduleTitle,
      lesson: { title: lesson.title, objective: lesson.objective },
      grounding: grounding.text,
    }) + `\n\n${languageDirective(language)}`,
    temperature: 0.5,
    maxTokens: 1200,
    abort: signal,
  });
  const content = prepareLessonContent(raw, grounding.text);
  return { ...content, citations: attributeBlocks(content.blocks, grounding.chunks) };
}

/**
 * Generates every pending lesson for one course, sequentially.
 *
 * A lesson that fails is marked `failed` and the job continues with the rest —
 * one bad model response must not throw away 19 good lessons. The job result
 * reports exactly what happened, and failed lessons are retryable individually.
 */
export function registerCourseJobs(jobs: JobRunner, deps: CourseJobDeps): void {
  jobs.register(COURSE_GENERATE_KIND, async (ctx) => {
    const language = ContentLanguage.safeParse(ctx.payload.language).success
      ? (ctx.payload.language as ContentLanguage)
      : DEFAULT_CONTENT_LANGUAGE;
    const courseId = typeof ctx.payload.course_id === "string" ? ctx.payload.course_id : "";
    const course = courseId ? deps.courses.get(ctx.canvasId, courseId) : null;
    if (!course) throw new Error("Course not found in this workspace");
    deps.courses.setStatus(ctx.canvasId, course.id, "generating");

    const pending = deps.courses.pendingLessons(ctx.canvasId, course.id);
    if (pending.length === 0) {
      deps.courses.setStatus(ctx.canvasId, course.id, "active");
      return { generated: 0, failed: 0, total: 0 };
    }

    let generated = 0;
    let failed = 0;
    for (let i = 0; i < pending.length; i++) {
      if (ctx.signal.aborted) break;
      const lesson = pending[i]!;
      const moduleTitle = course.modules.find((m) => m.id === lesson.module_id)?.title ?? "";
      const grounding = await buildCourseGrounding(ctx.canvasId, course.source_id, deps, `${lesson.title}. ${lesson.objective}`);
      deps.courses.setLesson(ctx.canvasId, lesson.id, { status: "generating" });
      ctx.progress(5 + Math.round((i / pending.length) * 90), `Writing lesson ${i + 1} of ${pending.length}: ${lesson.title}`);
      try {
        const content = await generateLessonContent(deps, course, lesson, moduleTitle, grounding, ctx.signal, language);
        deps.courses.setLesson(ctx.canvasId, lesson.id, { status: "ready", content });
        generated++;
      } catch {
        // A cancelled lesson is not a failed lesson: leave it pending so it is retried cleanly.
        if (ctx.signal.aborted) break;
        deps.courses.setLesson(ctx.canvasId, lesson.id, { status: "failed" });
        failed++;
      }
    }
    if (!ctx.signal.aborted) {
      deps.courses.setStatus(ctx.canvasId, course.id, "active");
      ctx.progress(98, "Finishing the course");
    }
    return { generated, failed, total: pending.length };
  });

  jobs.register(LESSON_GENERATE_KIND, async (ctx) => {
    const language = ContentLanguage.safeParse(ctx.payload.language).success
      ? (ctx.payload.language as ContentLanguage)
      : DEFAULT_CONTENT_LANGUAGE;
    const lessonId = typeof ctx.payload.lesson_id === "string" ? ctx.payload.lesson_id : "";
    const lesson = lessonId ? deps.courses.getLesson(ctx.canvasId, lessonId) : null;
    if (!lesson) throw new Error("Lesson not found in this workspace");
    const course = deps.courses.get(ctx.canvasId, lesson.course_id);
    if (!course) throw new Error("Course not found in this workspace");
    const moduleTitle = course.modules.find((m) => m.id === lesson.module_id)?.title ?? "";
    const grounding = await buildCourseGrounding(ctx.canvasId, course.source_id, deps, `${lesson.title}. ${lesson.objective}`);
    deps.courses.setLesson(ctx.canvasId, lesson.id, { status: "generating" });
    ctx.progress(20, "Writing the lesson");
    try {
      const content = await generateLessonContent(deps, course, lesson, moduleTitle, grounding, ctx.signal, language);
      deps.courses.setLesson(ctx.canvasId, lesson.id, { status: "ready", content });
      ctx.progress(95, "Saving");
      return { lesson_id: lesson.id, blocks: content.blocks.length };
    } catch (err) {
      if (!ctx.signal.aborted) deps.courses.setLesson(ctx.canvasId, lesson.id, { status: "failed" });
      throw err;
    }
  });
}
