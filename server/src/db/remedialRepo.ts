import { and, desc, eq } from "drizzle-orm";
import type { RemedialLesson } from "@canvas-learn/shared";
import { conceptKey, LessonBlock, BlockCitation } from "@canvas-learn/shared";
import { remedialLessons } from "./schema.js";
import type { Db } from "./client.js";

function parseBlocks(raw: string): RemedialLesson["blocks"] {
  try {
    const parsed = LessonBlock.array().safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function parseCitations(raw: string): RemedialLesson["citations"] {
  try {
    const parsed = BlockCitation.array().safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export class RemedialRepo {
  constructor(private db: Db) {}

  insert(remedial: RemedialLesson): RemedialLesson {
    this.db
      .insert(remedialLessons)
      .values({
        id: remedial.id,
        canvas_id: remedial.canvas_id,
        concept: conceptKey(remedial.concept),
        source_lesson_id: remedial.source_lesson_id,
        blocks: JSON.stringify(remedial.blocks),
        citations: JSON.stringify(remedial.citations),
        created_at: remedial.created_at,
      })
      .run();
    return remedial;
  }

  /** Newest explanation for one concept in one workspace (and its lesson). */
  latest(canvasId: string, lessonId: string, concept: string): RemedialLesson | null {
    const row = this.db
      .select()
      .from(remedialLessons)
      .where(
        and(
          eq(remedialLessons.canvas_id, canvasId),
          eq(remedialLessons.source_lesson_id, lessonId),
          eq(remedialLessons.concept, conceptKey(concept)),
        ),
      )
      .orderBy(desc(remedialLessons.created_at))
      .get();
    if (!row) return null;
    const blocks = parseBlocks(row.blocks);
    if (blocks.length === 0) return null;
    return {
      id: row.id,
      canvas_id: row.canvas_id,
      concept: row.concept,
      source_lesson_id: row.source_lesson_id,
      blocks,
      citations: parseCitations(row.citations),
      created_at: row.created_at,
    };
  }
}
