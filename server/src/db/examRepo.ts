import { sql } from "drizzle-orm";
import type { AttemptRow } from "../pipeline/masteryAnalytics.js";
import type { Db } from "./client.js";

export interface ExamResultRow {
  id: string;
  canvas_id: string;
  topic: string;
  concept: string;
  question: string;
  response: string;
  correct: boolean;
  partial: boolean;
  score: number;
  feedback: string;
  created_at: number;
}

/** Graded exam answers plus the union of every attempt that feeds analytics. */
export class ExamRepo {
  constructor(private db: Db) {}

  insert(row: ExamResultRow): ExamResultRow {
    this.db.run(sql`
      INSERT INTO exam_results (id, canvas_id, topic, concept, question, response, correct, partial, score, feedback, created_at)
      VALUES (${row.id}, ${row.canvas_id}, ${row.topic}, ${row.concept}, ${row.question}, ${row.response},
        ${row.correct ? 1 : 0}, ${row.partial ? 1 : 0}, ${row.score}, ${row.feedback}, ${row.created_at})
    `);
    return row;
  }

  listResults(canvasId: string): ExamResultRow[] {
    const rows = this.db.all(sql`
      SELECT id, canvas_id, topic, concept, question, response, correct, partial, score, feedback, created_at
      FROM exam_results WHERE canvas_id = ${canvasId} ORDER BY created_at ASC
    `) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      canvas_id: String(r.canvas_id),
      topic: String(r.topic),
      concept: String(r.concept),
      question: String(r.question),
      response: String(r.response),
      correct: Number(r.correct) === 1,
      partial: Number(r.partial) === 1,
      score: Number(r.score),
      feedback: String(r.feedback),
      created_at: Number(r.created_at),
    }));
  }

  /**
   * Every graded attempt in one workspace, in one shape. Practice rows carry their
   * concept in the grader JSON; checkpoint rows already store it; exams store it
   * beside the topic. Rows without a usable concept are skipped, not guessed.
   */
  attemptRows(canvasId: string): AttemptRow[] {
    const rows = this.db.all(sql`
      SELECT concept, correct, partial, at FROM (
        SELECT concept, correct, partial, created_at AS at
        FROM exam_results WHERE canvas_id = ${canvasId} AND concept <> ''
        UNION ALL
        SELECT json_extract(graded, '$.concept') AS concept, correct, 0 AS partial, created_at AS at
        FROM practice_attempts
        WHERE canvas_id = ${canvasId}
          AND graded IS NOT NULL
          AND json_extract(graded, '$.concept') IS NOT NULL
          AND json_extract(graded, '$.concept') <> ''
        UNION ALL
        SELECT concept, CASE WHEN verdict = 'correct' THEN 1 ELSE 0 END AS correct,
               CASE WHEN verdict = 'partial' THEN 1 ELSE 0 END AS partial, created_at AS at
        FROM checkpoint_attempts WHERE canvas_id = ${canvasId}
      )
    `) as Record<string, unknown>[];
    return rows
      .map((r) => ({
        concept: String(r.concept ?? ""),
        correct: Number(r.correct) === 1,
        partial: Number(r.partial) === 1,
        at: Number(r.at),
      }))
      .filter((r) => r.concept.trim().length > 0 && Number.isFinite(r.at));
  }
}
