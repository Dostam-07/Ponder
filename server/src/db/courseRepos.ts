import { and, asc, eq, sql } from "drizzle-orm";
import type {
  GraphCourseRow,
  Course,
  CourseModule,
  CoursePlan,
  CourseStatus,
  CourseSummary,
  Lesson,
  LessonAccess,
  LessonContent,
  LessonProgress,
  LessonStatus,
} from "@canvas-learn/shared";
import { courses, courseModules, lessons, lessonProgress, checkpointAttempts, lessonPrerequisites } from "./schema.js";
import { conceptKey } from "@canvas-learn/shared";
import type { Db } from "./client.js";

function safeContent(raw: string | null): LessonContent | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { blocks?: unknown };
    return Array.isArray(parsed.blocks) ? (parsed as LessonContent) : null;
  } catch {
    return null;
  }
}

export class CourseRepo {
  constructor(private db: Db) {}

  private courseRow(canvasId: string, courseId: string) {
    return this.db
      .select()
      .from(courses)
      .where(and(eq(courses.id, courseId), eq(courses.canvas_id, canvasId)))
      .get();
  }

  /** Full course (modules, lessons, progress) scoped to one workspace. */
  get(canvasId: string, courseId: string): Course | null {
    const course = this.courseRow(canvasId, courseId);
    if (!course) return null;
    const modules = this.db
      .select()
      .from(courseModules)
      .where(and(eq(courseModules.course_id, courseId), eq(courseModules.canvas_id, canvasId)))
      .orderBy(asc(courseModules.ord))
      .all();
    const lessonRows = this.db
      .select()
      .from(lessons)
      .where(and(eq(lessons.course_id, courseId), eq(lessons.canvas_id, canvasId)))
      .orderBy(asc(lessons.ord))
      .all();
    const progressRows = this.db
      .select()
      .from(lessonProgress)
      .where(eq(lessonProgress.canvas_id, canvasId))
      .all();
    const progressByLesson = new Map(progressRows.map((p) => [p.lesson_id, this.progressFromRow(p)]));

    const byModule = new Map<string, Lesson[]>();
    for (const l of lessonRows) {
      const list = byModule.get(l.module_id) ?? [];
      list.push({
        id: l.id,
        canvas_id: l.canvas_id,
        course_id: l.course_id,
        module_id: l.module_id,
        ord: l.ord,
        title: l.title,
        objective: l.objective,
        est_minutes: l.est_minutes,
        status: l.status as LessonStatus,
        content: safeContent(l.content),
        progress: progressByLesson.get(l.id) ?? null,
      });
      byModule.set(l.module_id, list);
    }

    return {
      id: course.id,
      canvas_id: course.canvas_id,
      title: course.title,
      goal: course.goal,
      source_id: course.source_id ?? null,
      status: course.status as CourseStatus,
      created_at: course.created_at,
      updated_at: course.updated_at,
      modules: modules.map((m): CourseModule => ({
        id: m.id,
        title: m.title,
        ord: m.ord,
        lessons: byModule.get(m.id) ?? [],
      })),
    };
  }

  list(canvasId: string): CourseSummary[] {
    const rows = this.db.select().from(courses).where(eq(courses.canvas_id, canvasId)).orderBy(sql`updated_at DESC`).all();
    return rows.map((c) => {
      const counts = this.db
        .select({
          total: sql<number>`COUNT(*)`,
          ready: sql<number>`COALESCE(SUM(CASE WHEN status = 'ready' THEN 1 ELSE 0 END), 0)`,
          done: sql<number>`COALESCE(SUM(CASE WHEN completed_at IS NOT NULL THEN 1 ELSE 0 END), 0)`,
        })
        .from(lessons)
        .leftJoin(lessonProgress, and(eq(lessonProgress.lesson_id, lessons.id), eq(lessonProgress.canvas_id, canvasId)))
        .where(eq(lessons.course_id, c.id))
        .get();
      return {
        id: c.id,
        canvas_id: c.canvas_id,
        title: c.title,
        goal: c.goal,
        status: c.status as CourseStatus,
        lesson_count: counts?.total ?? 0,
        ready_count: counts?.ready ?? 0,
        completed_count: counts?.done ?? 0,
        updated_at: c.updated_at,
      };
    });
  }

  /** Courses with modules, ordered lessons and prerequisites, for the concept graph. */
  graphCourses(canvasId: string): GraphCourseRow[] {
    const courseRows = this.db.select().from(courses).where(eq(courses.canvas_id, canvasId)).all();
    if (courseRows.length === 0) return [];
    const moduleRows = this.db
      .select()
      .from(courseModules)
      .where(eq(courseModules.canvas_id, canvasId))
      .orderBy(asc(courseModules.ord))
      .all();
    const lessonRows = this.db
      .select()
      .from(lessons)
      .where(eq(lessons.canvas_id, canvasId))
      .orderBy(asc(lessons.ord))
      .all();
    return courseRows.map((c) => ({
      id: c.id,
      title: c.title,
      modules: moduleRows
        .filter((m) => m.course_id === c.id)
        .map((m) => ({
          id: m.id,
          title: m.title,
          course_id: c.id,
          lessons: lessonRows
            .filter((l) => l.module_id === m.id)
            .map((l) => ({ id: l.id, title: l.title, objective: l.objective, module_id: l.module_id, course_id: l.course_id })),
        })),
    }));
  }

  /** Every stored prerequisite edge in one workspace. */
  allPrerequisites(canvasId: string): { lesson_id: string; prerequisite_lesson_id: string }[] {
    return this.db
      .select({ lesson_id: lessonPrerequisites.lesson_id, prerequisite_lesson_id: lessonPrerequisites.prerequisite_lesson_id })
      .from(lessonPrerequisites)
      .where(eq(lessonPrerequisites.canvas_id, canvasId))
      .all();
  }

  create(canvasId: string, courseId: string, plan: CoursePlan, sourceId: string | null): Course {
    const now = Date.now();
    this.db.transaction((tx) => {
      tx.insert(courses)
        .values({
          id: courseId,
          canvas_id: canvasId,
          source_id: sourceId,
          title: plan.title,
          goal: plan.goal,
          status: "draft",
          created_at: now,
          updated_at: now,
        })
        .run();
      let moduleOrd = 0;
      let lessonOrd = 0;
      for (const m of plan.modules) {
        const moduleId = crypto.randomUUID();
        tx.insert(courseModules).values({ id: moduleId, canvas_id: canvasId, course_id: courseId, ord: moduleOrd++, title: m.title }).run();
        for (const l of m.lessons) {
          tx.insert(lessons)
            .values({
              id: crypto.randomUUID(),
              canvas_id: canvasId,
              course_id: courseId,
              module_id: moduleId,
              ord: lessonOrd++,
              title: l.title,
              objective: l.objective,
              est_minutes: l.est_minutes,
              status: "planned",
              content: null,
              created_at: now,
              updated_at: now,
            })
            .run();
        }
      }
    });
    this.rebuildPrereqs(canvasId, courseId);
    return this.get(canvasId, courseId)!;
  }

  /** Replace a plan's structure while nothing has been generated yet. */
  editPlan(canvasId: string, courseId: string, plan: CoursePlan): Course | "not_found" | "locked" {
    const course = this.courseRow(canvasId, courseId);
    if (!course) return "not_found";
    const ready = this.db
      .select({ n: sql<number>`COUNT(*)` })
      .from(lessons)
      .where(and(eq(lessons.course_id, courseId), sql`status <> 'planned'`))
      .get();
    if ((ready?.n ?? 0) > 0) return "locked";
    const now = Date.now();
    this.db.transaction((tx) => {
      tx.delete(courseModules).where(eq(courseModules.course_id, courseId)).run();
      tx.update(courses).set({ title: plan.title, goal: plan.goal, updated_at: now }).where(eq(courses.id, courseId)).run();
      let moduleOrd = 0;
      let lessonOrd = 0;
      for (const m of plan.modules) {
        const moduleId = crypto.randomUUID();
        tx.insert(courseModules).values({ id: moduleId, canvas_id: canvasId, course_id: courseId, ord: moduleOrd++, title: m.title }).run();
        for (const l of m.lessons) {
          tx.insert(lessons)
            .values({
              id: crypto.randomUUID(),
              canvas_id: canvasId,
              course_id: courseId,
              module_id: moduleId,
              ord: lessonOrd++,
              title: l.title,
              objective: l.objective,
              est_minutes: l.est_minutes,
              status: "planned",
              content: null,
              created_at: now,
              updated_at: now,
            })
            .run();
        }
      }
    });
    this.rebuildPrereqs(canvasId, courseId);
    return this.get(canvasId, courseId)!;
  }

  setStatus(canvasId: string, courseId: string, status: CourseStatus) {
    this.db
      .update(courses)
      .set({ status, updated_at: Date.now() })
      .where(and(eq(courses.id, courseId), eq(courses.canvas_id, canvasId)))
      .run();
  }

  getLesson(canvasId: string, lessonId: string): Lesson | null {
    const l = this.db
      .select()
      .from(lessons)
      .where(and(eq(lessons.id, lessonId), eq(lessons.canvas_id, canvasId)))
      .get();
    if (!l) return null;
    const p = this.db
      .select()
      .from(lessonProgress)
      .where(and(eq(lessonProgress.lesson_id, lessonId), eq(lessonProgress.canvas_id, canvasId)))
      .get();
    return {
      id: l.id,
      canvas_id: l.canvas_id,
      course_id: l.course_id,
      module_id: l.module_id,
      ord: l.ord,
      title: l.title,
      objective: l.objective,
      est_minutes: l.est_minutes,
      status: l.status as LessonStatus,
      content: safeContent(l.content),
      progress: p ? this.progressFromRow(p) : null,
    };
  }

  /** Lessons that still need content, in course order. */
  pendingLessons(canvasId: string, courseId: string): Lesson[] {
    const rows = this.db
      .select({ id: lessons.id })
      .from(lessons)
      .where(and(eq(lessons.course_id, courseId), eq(lessons.canvas_id, canvasId), sql`status IN ('planned','failed')`))
      .orderBy(asc(lessons.ord))
      .all();
    return rows.map((r) => this.getLesson(canvasId, r.id)!).filter(Boolean);
  }

  allLessons(canvasId: string, courseId: string): Lesson[] {
    const rows = this.db
      .select({ id: lessons.id })
      .from(lessons)
      .where(and(eq(lessons.course_id, courseId), eq(lessons.canvas_id, canvasId)))
      .orderBy(asc(lessons.ord))
      .all();
    return rows.map((r) => this.getLesson(canvasId, r.id)!).filter(Boolean);
  }

  setLesson(canvasId: string, lessonId: string, patch: { status?: LessonStatus; content?: LessonContent | null }) {
    const now = Date.now();
    const row = this.db
      .select({ course_id: lessons.course_id })
      .from(lessons)
      .where(and(eq(lessons.id, lessonId), eq(lessons.canvas_id, canvasId)))
      .get();
    if (!row) return;
    this.db
      .update(lessons)
      .set({
        ...(patch.status ? { status: patch.status } : {}),
        ...(patch.content !== undefined ? { content: patch.content ? JSON.stringify(patch.content) : null } : {}),
        updated_at: now,
      })
      .where(and(eq(lessons.id, lessonId), eq(lessons.canvas_id, canvasId)))
      .run();
    this.db.update(courses).set({ updated_at: now }).where(eq(courses.id, row.course_id)).run();
  }

  markProgress(canvasId: string, lessonId: string, kind: "read" | "complete") {
    const now = Date.now();
    const existing = this.db
      .select()
      .from(lessonProgress)
      .where(and(eq(lessonProgress.lesson_id, lessonId), eq(lessonProgress.canvas_id, canvasId)))
      .get();
    if (!existing) {
      this.db
        .insert(lessonProgress)
        .values({ canvas_id: canvasId, lesson_id: lessonId, read_at: now, completed_at: kind === "complete" ? now : null })
        .run();
    } else {
      this.db
        .update(lessonProgress)
        .set({
          read_at: existing.read_at ?? now,
          completed_at: kind === "complete" ? existing.completed_at ?? now : existing.completed_at,
        })
        .where(and(eq(lessonProgress.lesson_id, lessonId), eq(lessonProgress.canvas_id, canvasId)))
        .run();
    }
  }

  /** Completed lesson count for a course, used to close a finished course. */
  courseCompletion(canvasId: string, courseId: string): { total: number; done: number } {
    const r = this.db
      .select({
        total: sql<number>`COUNT(*)`,
        done: sql<number>`COALESCE(SUM(CASE WHEN lesson_progress.completed_at IS NOT NULL THEN 1 ELSE 0 END), 0)`,
      })
      .from(lessons)
      .leftJoin(lessonProgress, and(eq(lessonProgress.lesson_id, lessons.id), eq(lessonProgress.canvas_id, canvasId)))
      .where(eq(lessons.course_id, courseId))
      .get();
    return { total: r?.total ?? 0, done: r?.done ?? 0 };
  }

  delete(canvasId: string, courseId: string): boolean {
    const r = this.db.delete(courses).where(and(eq(courses.id, courseId), eq(courses.canvas_id, canvasId))).run();
    return r.changes > 0;
  }

  private progressFromRow(p: typeof lessonProgress.$inferSelect): LessonProgress {
    return {
      lesson_id: p.lesson_id,
      read_at: p.read_at ?? null,
      completed_at: p.completed_at ?? null,
      unlocked_at: p.unlocked_at ?? null,
    };
  }

  /**
   * Per-lesson access for a course.
   *
   * A lesson is locked only when the lesson before it is not complete and the
   * learner has not already opened it (a read counts, and so does an explicit
   * override). The first lesson is never locked, and completed lessons always
   * stay open.
   */
  accessFor(canvasId: string, courseId: string): LessonAccess[] {
    const all = this.allLessons(canvasId, courseId);
    const course = this.get(canvasId, courseId);
    const moduleTitle = (lesson: Lesson) =>
      course?.modules.find((m) => m.id === lesson.module_id)?.title ?? "This module";
    const open = (lessonId: string): LessonAccess => ({
      lesson_id: lessonId,
      locked: false,
      blocked_by: null,
      reason: null,
      missing_concepts: [],
      blockers: [],
    });
    const byId = new Map(all.map((l) => [l.id, l]));

    return all.map((lesson, i) => {
      const progress = lesson.progress;
      if (i === 0 || progress?.completed_at || progress?.read_at || progress?.unlocked_at) return open(lesson.id);

      const blockers: LessonAccess["blockers"] = [];
      for (const id of this.prerequisitesFor(canvasId, courseId, lesson.id)) {
        const prereq = byId.get(id);
        if (!prereq) continue;
        if (!prereq.progress?.completed_at) {
          blockers.push({
            lesson_id: prereq.id,
            title: prereq.title,
            module_title: moduleTitle(prereq),
            reason: "previous_incomplete",
            missing_concepts: [],
          });
          continue;
        }
        // Completion alone is not enough when that lesson tested something:
        // every checkpoint concept needs a correct (or partly correct) latest answer.
        const missing = this.missingCheckConcepts(canvasId, prereq);
        if (missing.length > 0) {
          blockers.push({
            lesson_id: prereq.id,
            title: prereq.title,
            module_title: moduleTitle(prereq),
            reason: "mastery",
            missing_concepts: missing,
          });
        }
      }
      if (blockers.length === 0) return open(lesson.id);

      const first = blockers[0]!;
      return {
        lesson_id: lesson.id,
        locked: true,
        blocked_by: {
          id: first.lesson_id,
          title: first.title,
          module_title: first.module_title,
          complete: Boolean(byId.get(first.lesson_id)?.progress?.completed_at),
        },
        reason: first.reason,
        missing_concepts: first.missing_concepts,
        blockers,
      };
    });
  }

  /**
   * Rebuild the prerequisite set for a course.
   *
   * The lesson before always counts. Earlier lessons also count when their
   * objective shares at least two distinctive words with this one (up to three
   * prerequisites total), so a lesson that revisits an earlier idea waits for it.
   * Derived from titles/objectives only — content may not exist yet.
   */
  rebuildPrereqs(canvasId: string, courseId: string): void {
    const all = this.allLessons(canvasId, courseId);
    const stop = new Set([
      "this", "that", "with", "from", "into", "what", "when", "which", "their", "there", "then",
      "than", "have", "were", "will", "your", "also", "such", "only", "more", "most", "about",
      "after", "before", "being", "other", "some", "these", "those", "because", "while", "where",
      "would", "could", "should", "need", "needs", "uses", "used", "explain", "connect", "describe",
      "works", "same", "both",
    ]);
    const words = (text: string) =>
      new Set((text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter((w) => !stop.has(w)));

    this.db.delete(lessonPrerequisites).where(eq(lessonPrerequisites.canvas_id, canvasId)).run();
    all.forEach((lesson, i) => {
      if (i === 0) return;
      const wanted = words(`${lesson.title} ${lesson.objective}`);
      const extras: string[] = [];
      for (let j = i - 2; j >= 0 && extras.length < 2; j--) {
        const other = all[j]!;
        const shared = [...words(`${other.title} ${other.objective}`)].filter((w) => wanted.has(w));
        if (shared.length >= 2) extras.push(other.id);
      }
      for (const id of [all[i - 1]!.id, ...extras]) {
        this.db
          .insert(lessonPrerequisites)
          .values({ canvas_id: canvasId, lesson_id: lesson.id, prerequisite_lesson_id: id })
          .onConflictDoNothing()
          .run();
      }
    });
  }

  /** Prerequisite lesson ids for one lesson (falls back to the lesson before it). */
  prerequisitesFor(canvasId: string, courseId: string, lessonId: string): string[] {
    const rows = this.db
      .select()
      .from(lessonPrerequisites)
      .where(and(eq(lessonPrerequisites.canvas_id, canvasId), eq(lessonPrerequisites.lesson_id, lessonId)))
      .all();
    if (rows.length > 0) return rows.map((r) => r.prerequisite_lesson_id);
    const all = this.allLessons(canvasId, courseId);
    const i = all.findIndex((l) => l.id === lessonId);
    return i > 0 ? [all[i - 1]!.id] : [];
  }

  /** Checkpoint concepts on a lesson whose latest answer was not correct/partial. */
  private missingCheckConcepts(canvasId: string, lesson: Lesson): string[] {
    const checks = (lesson.content?.blocks ?? []).filter((b) => b.type === "check");
    if (checks.length === 0) return [];
    const attempts = this.db
      .select()
      .from(checkpointAttempts)
      .where(
        and(
          eq(checkpointAttempts.canvas_id, canvasId),
          eq(checkpointAttempts.source_kind, "lesson"),
          eq(checkpointAttempts.source_id, lesson.id),
        ),
      )
      .orderBy(asc(checkpointAttempts.created_at))
      .all();
    const latest = new Map<string, string>();
    for (const a of attempts) latest.set(conceptKey(a.concept), a.verdict);
    const missing: string[] = [];
    for (const check of checks) {
      if (check.type !== "check") continue;
      const verdict = latest.get(conceptKey(check.concept));
      if (verdict !== "correct" && verdict !== "partial" && !missing.includes(check.concept)) {
        missing.push(check.concept);
      }
    }
    return missing;
  }

  /** Explicit "open anyway": recorded so the lesson stays open after a reload. */
  unlockLesson(canvasId: string, lessonId: string): boolean {
    const lesson = this.getLesson(canvasId, lessonId);
    if (!lesson) return false;
    const now = Date.now();
    const existing = this.db
      .select()
      .from(lessonProgress)
      .where(and(eq(lessonProgress.lesson_id, lessonId), eq(lessonProgress.canvas_id, canvasId)))
      .get();
    if (!existing) {
      this.db
        .insert(lessonProgress)
        .values({ canvas_id: canvasId, lesson_id: lessonId, read_at: now, unlocked_at: now })
        .run();
    } else {
      this.db
        .update(lessonProgress)
        .set({ unlocked_at: existing.unlocked_at ?? now })
        .where(and(eq(lessonProgress.lesson_id, lessonId), eq(lessonProgress.canvas_id, canvasId)))
        .run();
    }
    return true;
  }
}
