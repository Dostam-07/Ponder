import type { Course, Lesson, LessonRationale, RationaleEvidence } from "@canvas-learn/shared";

/**
 * Build a lesson rationale from stored rows only.
 *
 * Sources of truth: the course plan (titles/objectives/order), `lesson_progress`
 * for completion, and the citations already attached to the lesson content.
 * When a lesson has no citation, it is reported as unsourced — never described
 * as evidence-backed.
 */
export function buildLessonRationale(course: Course, lesson: Lesson, all: Lesson[]): LessonRationale {
  const index = all.findIndex((l) => l.id === lesson.id);
  const position = (index >= 0 ? index : 0) + 1;
  const previous = index > 0 ? all[index - 1] : undefined;
  const next = index >= 0 && index < all.length - 1 ? all[index + 1] : undefined;
  const moduleOf = (l: Lesson) => course.modules.find((m) => m.id === l.module_id)?.title ?? "This module";

  const linked = (l: Lesson) => ({
    id: l.id,
    title: l.title,
    module_title: moduleOf(l),
    complete: Boolean(l.progress?.completed_at),
  });

  const evidence = new Map<string, RationaleEvidence>();
  for (const bc of lesson.content?.citations ?? []) {
    const c = bc.citation;
    const current = evidence.get(c.material_id) ?? {
      material_id: c.material_id,
      material_title: c.material_title,
      pages: [],
      blocks: 0,
    };
    current.blocks += 1;
    if (c.page && !current.pages.includes(c.page)) current.pages.push(c.page);
    evidence.set(c.material_id, current);
  }
  const sources = [...evidence.values()].map((e) => ({ ...e, pages: [...e.pages].sort((a, b) => a - b) }));

  const why: string[] = [];
  why.push(`It teaches “${lesson.objective}”.`);
  if (previous && previous.module_id === lesson.module_id) {
    why.push(`It comes after “${previous.title}” in ${moduleOf(lesson)}.`);
  } else if (previous) {
    why.push(`It opens ${moduleOf(lesson)}, after “${previous.title}”.`);
  } else {
    why.push("It is where this course starts.");
  }
  for (const source of sources.slice(0, 3)) {
    const where = source.pages.length
      ? `page${source.pages.length > 1 ? "s" : ""} ${source.pages.join(", ")}`
      : `${source.blocks} passage${source.blocks > 1 ? "s" : ""}`;
    why.push(`It quotes “${source.material_title}” (${where}).`);
  }
  if (next) why.push(`It prepares “${next.title}”.`);

  return {
    lesson_id: lesson.id,
    title: lesson.title,
    objective: lesson.objective,
    why: why.slice(0, 8),
    prerequisites: previous ? [linked(previous)] : [],
    unlocks: next ? [linked(next)] : [],
    evidence: sources,
    unsourced: sources.length === 0,
    position,
    total_lessons: Math.max(1, all.length),
  };
}
