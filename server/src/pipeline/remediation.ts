import type { Citation, Course, ConceptMastery, Lesson, RemediationPlan, RemediationTarget } from "@canvas-learn/shared";

const STOP = new Set([
  "this", "that", "with", "from", "into", "does", "what", "when", "which", "their", "there", "then",
  "than", "have", "were", "will", "your", "also", "such", "only", "more", "most", "about", "after",
  "before", "being", "other", "some", "these", "those", "because", "while", "where", "would", "could",
  "should", "need", "needs", "uses", "used", "they", "them", "must", "each", "both", "same", "like",
  "make", "makes", "made", "explain", "describe", "indeed", "very", "much", "many", "hard",
]);

function words(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter((w) => !STOP.has(w)),
  );
}

function lessonBody(lesson: Lesson): string {
  return (lesson.content?.blocks ?? [])
    .map((b) => {
      if (b.type === "check") return `${b.concept} ${b.prompt}`;
      if (b.type === "source") return b.quote;
      return b.text;
    })
    .join(" ");
}

/** Where the concept sits in FSRS right now, honestly reported when unseen. */
export function masterySnapshot(mastery: ConceptMastery | undefined, now = Date.now()): RemediationPlan["mastery"] {
  if (!mastery) return { status: "new", times_reviewed: 0, due_at: null, stability: 0 };
  return {
    status: mastery.review_state.due_at <= now ? "lapsed" : "reviewing",
    times_reviewed: mastery.review_state.times_reviewed,
    due_at: mastery.review_state.due_at,
    stability: Math.round((mastery.review_state.stability || 0) * 100) / 100,
  };
}

function firstCitation(lesson: Lesson): Citation | null {
  const citations = lesson.content?.citations ?? [];
  return citations.length > 0 ? citations[0]!.citation : null;
}

/**
 * Choose the lesson to revisit for one concept.
 *
 * Deterministic: token overlap (title/objective weighted double), exact concept
 * phrase, a bonus for earlier lessons and for a checkpoint that already tests
 * the same concept. Ties break toward the earlier lesson.
 */
export function planRemediation(input: {
  course: Course;
  all: Lesson[];
  current: Lesson;
  concept: string;
  mastery?: ConceptMastery;
  now?: number;
}): RemediationPlan {
  const { course, all, current, concept } = input;
  const snapshot = masterySnapshot(input.mastery, input.now);
  const wanted = words(concept);
  const conceptLower = concept.toLowerCase().trim();
  const moduleOf = (l: Lesson) => course.modules.find((m) => m.id === l.module_id)?.title ?? "This module";
  const currentIndex = all.findIndex((l) => l.id === current.id);

  const scored = all
    .map((lesson, index) => {
      if (lesson.id === current.id) return null;
      const head = `${lesson.title} ${lesson.objective}`;
      const body = lessonBody(lesson);
      const headTokens = words(head);
      const bodyTokens = words(body);
      const hits = [...wanted].filter((w) => headTokens.has(w) || bodyTokens.has(w));
      if (hits.length === 0 && !body.toLowerCase().includes(conceptLower)) return null;
      let score = hits.reduce((n, w) => n + (headTokens.has(w) ? 2 : 1), 0);
      if (body.toLowerCase().includes(conceptLower)) score += 3;
      if ((lesson.content?.blocks ?? []).some((b) => b.type === "check" && b.concept.toLowerCase() === conceptLower)) score += 3;
      score += index < currentIndex ? 1.5 : -0.75;
      return { lesson, index, score, hits };
    })
    .filter((x): x is { lesson: Lesson; index: number; score: number; hits: string[] } => x !== null)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const best = scored[0];
  if (!best) {
    return {
      concept,
      mastery: snapshot,
      target: null,
      note:
        all.length <= 1
          ? "This is the only lesson in the course, so there is no earlier lesson to revisit. Re-read the passage this question came from."
          : `No other lesson in this course covers “${concept}” yet. Re-read the passage this question came from, then come back to this check.`,
    };
  }

  const terms = best.hits.slice(0, 3).map((w) => `“${w}”`).join(", ");
  const target: RemediationTarget = {
    lesson_id: best.lesson.id,
    title: best.lesson.title,
    module_title: moduleOf(best.lesson),
    reason: terms
      ? `It covers ${terms}${best.index < currentIndex ? " earlier in the course" : ""}.`
      : `It already works with “${concept}”.`,
    citation: firstCitation(best.lesson),
  };
  return {
    concept,
    mastery: snapshot,
    target,
    note:
      best.index < currentIndex
        ? `Revisit “${best.lesson.title}” before trying this check again.`
        : `“${best.lesson.title}” covers this too — try it next.`,
  };
}
