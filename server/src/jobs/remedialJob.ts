import type { CourseRepo } from "../db/courseRepos.js";
import type { ChunkRepo } from "../db/chunkRepos.js";
import type { RemedialRepo } from "../db/remedialRepo.js";
import type { Embedder } from "../embeddings/ollama.js";
import type { ModelRouter } from "../llm/router.js";
import type { JobRunner } from "./runner.js";
import { retrieve } from "../retrieval/retrieve.js";
import { chunksToGrounding } from "../retrieval/retrieve.js";
import { normalizeRemedial, REMEDIAL_SYSTEM, remedialPrompt } from "../pipeline/remedial.js";

export const REMEDIAL_JOB_KIND = "write_remedial";

export interface RemedialJobDeps {
  router: ModelRouter;
  courses: CourseRepo;
  chunks: ChunkRepo;
  remedials: RemedialRepo;
  embedder?: Embedder;
}

/**
 * Write a short explanation for one missed concept from the workspace's own
 * indexed passages. Fails rather than inventing when nothing covers it.
 */
export function registerRemedialJob(jobs: JobRunner, deps: RemedialJobDeps): void {
  jobs.register(REMEDIAL_JOB_KIND, async (ctx) => {
    const lessonId = typeof ctx.payload.lesson_id === "string" ? ctx.payload.lesson_id : "";
    const concept = typeof ctx.payload.concept === "string" ? ctx.payload.concept.trim().slice(0, 80) : "";
    if (!lessonId || !concept) throw new Error("A lesson and a concept are required");
    const lesson = deps.courses.getLesson(ctx.canvasId, lessonId);
    if (!lesson) throw new Error("Lesson not found in this workspace");

    ctx.progress(10, "Finding the passages that explain this");
    const result = await retrieve(
      { chunks: deps.chunks, embedder: deps.embedder },
      { canvasId: ctx.canvasId, query: `${lesson.title} ${concept}`, k: 6 },
    );
    if (result.chunks.length === 0) {
      throw new Error("No indexed passage covers this concept yet. Add a source and index it, then try again.");
    }

    ctx.progress(45, "Writing a shorter explanation");
    const prompt = remedialPrompt({
      concept,
      lessonTitle: lesson.title,
      grounding: chunksToGrounding(result.chunks, 5000),
    });
    // One retry with a stricter instruction: paraphrases sometimes share too few
    // words with the passage to be attributable, and an uncited explanation is not shown.
    let normalized = normalizeRemedial(
      await deps.router.generateJsonWithRetry("quality", { system: REMEDIAL_SYSTEM, prompt }),
      result.chunks,
    );
    if (!normalized) {
      ctx.progress(70, "Re-wording so it can be traced to the source");
      normalized = normalizeRemedial(
        await deps.router.generateJsonWithRetry("quality", {
          system: `${REMEDIAL_SYSTEM}

Your previous attempt could not be traced back to a passage. Quote the passage's own wording directly in at least one prose block.`,
          prompt,
        }),
        result.chunks,
      );
    }
    if (!normalized) {
      throw new Error("The explanation could not be traced back to a real passage, so it was not saved. Try again.");
    }

    ctx.progress(90, "Saving the explanation");
    const remedial = deps.remedials.insert({
      id: crypto.randomUUID(),
      canvas_id: ctx.canvasId,
      concept,
      source_lesson_id: lesson.id,
      blocks: normalized.blocks,
      citations: normalized.citations,
      created_at: Date.now(),
    });
    return { remedial_id: remedial.id, citations: normalized.citations.length };
  });
}
