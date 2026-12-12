import { and, asc, eq } from "drizzle-orm";
import type { CheckpointAttempt, CheckpointSource, CheckpointVerdict } from "@canvas-learn/shared";
import { checkpointAttempts } from "./schema.js";
import type { Db } from "./client.js";

type Row = typeof checkpointAttempts.$inferSelect;

function toAttempt(r: Row): CheckpointAttempt {
  return {
    id: r.id,
    canvas_id: r.canvas_id,
    source_kind: r.source_kind as CheckpointSource,
    source_id: r.source_id,
    ord: r.ord,
    concept: r.concept,
    prompt: r.prompt,
    answer: r.answer,
    verdict: r.verdict as CheckpointVerdict,
    score: r.score,
    feedback: r.feedback,
    created_at: r.created_at,
  };
}

export class CheckpointRepo {
  constructor(private db: Db) {}

  insert(attempt: CheckpointAttempt): CheckpointAttempt {
    this.db
      .insert(checkpointAttempts)
      .values({
        id: attempt.id,
        canvas_id: attempt.canvas_id,
        source_kind: attempt.source_kind,
        source_id: attempt.source_id,
        ord: attempt.ord,
        concept: attempt.concept,
        prompt: attempt.prompt,
        answer: attempt.answer,
        verdict: attempt.verdict,
        score: attempt.score,
        feedback: attempt.feedback,
        created_at: attempt.created_at,
      })
      .run();
    return attempt;
  }

  listForSource(canvasId: string, kind: CheckpointSource, sourceId: string): CheckpointAttempt[] {
    return this.db
      .select()
      .from(checkpointAttempts)
      .where(
        and(
          eq(checkpointAttempts.canvas_id, canvasId),
          eq(checkpointAttempts.source_kind, kind),
          eq(checkpointAttempts.source_id, sourceId),
        ),
      )
      .orderBy(asc(checkpointAttempts.ord), asc(checkpointAttempts.created_at))
      .all()
      .map(toAttempt);
  }

  /** Latest answer for one checkpoint, so the UI does not ask twice by accident. */
  latest(canvasId: string, kind: CheckpointSource, sourceId: string, ord: number): CheckpointAttempt | undefined {
    const rows = this.listForSource(canvasId, kind, sourceId).filter((a) => a.ord === ord);
    return rows.at(-1);
  }
}
