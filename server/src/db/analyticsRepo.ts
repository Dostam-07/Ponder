import { sql } from "drizzle-orm";
import type { Db } from "./client.js";

/** Completion and generated-media totals for one workspace, from stored rows only. */
export class AnalyticsRepo {
  constructor(private db: Db) {}

  completion(canvasId: string): { courses: number; lessons: number; completed_lessons: number } {
    const courses = this.db.all(sql`SELECT COUNT(*) AS n FROM courses WHERE canvas_id = ${canvasId}`)[0] as { n?: number } | undefined;
    const lessons = this.db.all(sql`
      SELECT COUNT(*) AS total,
             COALESCE(SUM(CASE WHEN lp.completed_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS done
      FROM lessons l
      LEFT JOIN lesson_progress lp ON lp.lesson_id = l.id AND lp.canvas_id = ${canvasId}
      WHERE l.canvas_id = ${canvasId}
    `)[0] as { total?: number; done?: number } | undefined;
    return {
      courses: Number(courses?.n ?? 0),
      lessons: Number(lessons?.total ?? 0),
      completed_lessons: Number(lessons?.done ?? 0),
    };
  }

  media(canvasId: string): { videos: number; podcasts: number; total_duration_ms: number; total_bytes: number } {
    const rows = this.db.all(sql`
      SELECT kind, COUNT(*) AS n, COALESCE(SUM(duration_ms), 0) AS ms, COALESCE(SUM(bytes), 0) AS bytes
      FROM media_assets WHERE canvas_id = ${canvasId} GROUP BY kind
    `) as { kind?: string; n?: number; ms?: number; bytes?: number }[];
    let videos = 0;
    let podcasts = 0;
    let total_duration_ms = 0;
    let total_bytes = 0;
    for (const row of rows) {
      const n = Number(row.n ?? 0);
      if (row.kind === "video") videos += n;
      if (row.kind === "podcast") podcasts += n;
      total_duration_ms += Number(row.ms ?? 0);
      total_bytes += Number(row.bytes ?? 0);
    }
    return { videos, podcasts, total_duration_ms, total_bytes };
  }
}
