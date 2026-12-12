import type { CourseRepo } from "../db/courseRepos.js";
import type { ChunkRepo } from "../db/chunkRepos.js";
import type { Embedder } from "../embeddings/ollama.js";
import type { JobRunner } from "./runner.js";
import { retrieve } from "../retrieval/retrieve.js";
import { attributeBlocks } from "../pipeline/citations.js";

export const BACKFILL_CITATIONS_KIND = "backfill_citations";

export interface CitationBackfillDeps {
  courses: CourseRepo;
  chunks: ChunkRepo;
  embedder?: Embedder;
}

/**
 * Trace existing lessons back to their sources without rewriting their prose.
 *
 * Lessons written before citations existed keep their exact blocks; this only
 * looks each block up against the indexed passages and stores the matches. A
 * lesson with nothing to trace stays uncited, and its report says so.
 */
export function registerCitationBackfillJob(jobs: JobRunner, deps: CitationBackfillDeps): void {
  jobs.register(BACKFILL_CITATIONS_KIND, async (ctx) => {
    const courseId = typeof ctx.payload.course_id === "string" ? ctx.payload.course_id : "";
    const force = ctx.payload.force === true;
    const course = courseId ? deps.courses.get(ctx.canvasId, courseId) : null;
    if (courseId && !course) throw new Error("Course not found in this workspace");

    const targets = course ? [course] : [];
    if (!course) {
      for (const summary of deps.courses.list(ctx.canvasId)) {
        const full = deps.courses.get(ctx.canvasId, summary.id);
        if (full) targets.push(full);
      }
    }

    const total = targets.reduce((n, c) => n + c.modules.flatMap((m) => m.lessons).filter((l) => l.status === "ready" && l.content).length, 0);
    let done = 0;
    let lessons = 0;
    let updated = 0;
    let skipped = 0;
    let noSource = 0;
    const details: { lesson_id: string; citations: number; reason: string }[] = [];

    for (const c of targets) {
      for (const l of c.modules.flatMap((m) => m.lessons)) {
        if (ctx.signal.aborted) throw new Error("Cancelled");
        if (l.status !== "ready" || !l.content) continue;
        lessons++;
        done++;
        ctx.progress(Math.round((done / Math.max(total, 1)) * 95), `Tracing citations: ${l.title}`);
        if (l.content.citations.length > 0 && !force) {
          skipped++;
          details.push({ lesson_id: l.id, citations: l.content.citations.length, reason: "already cited" });
          continue;
        }
        const found = await retrieve(
          { chunks: deps.chunks, embedder: deps.embedder },
          { canvasId: ctx.canvasId, query: `${l.title}. ${l.objective}`, materialId: c.source_id ?? undefined, k: 12, budgetChars: 12_000 },
        );
        if (found.chunks.length === 0) {
          noSource++;
          details.push({ lesson_id: l.id, citations: 0, reason: "no indexed source" });
          continue;
        }
        const citations = attributeBlocks(l.content.blocks, found.chunks);
        deps.courses.setLesson(ctx.canvasId, l.id, { content: { ...l.content, citations } });
        updated++;
        details.push({ lesson_id: l.id, citations: citations.length, reason: citations.length > 0 ? "traced" : "no matching passage" });
      }
    }

    return { lessons, updated, skipped, no_source: noSource, details };
  });
}
