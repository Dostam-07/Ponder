import type { MasteryAnalytics, MasteryObjective } from "@canvas-learn/shared";

/**
 * Mastery analytics (P1.6) derived from real attempts only: practice attempts,
 * checkpoint attempts and graded exam answers. Nothing is modelled or estimated.
 *
 * Definitions, so the UI can state them plainly:
 *  - accuracy: correct attempts / all attempts (partial counts as not correct)
 *  - retention(7|30): among attempts made at least 7/30 days AFTER the concept's
 *    first attempt, the share that were correct. Empty until such attempts exist.
 *  - trend: six Monday-to-Sunday UTC buckets, oldest first
 *  - weak spots: at least two attempts and accuracy below 0.7, lowest first
 */

export interface AttemptRow {
  concept: string;
  correct: boolean;
  partial: boolean;
  at: number;
}

const DAY = 86_400_000;
const WEEK = 7 * DAY;

function weekStart(at: number): number {
  const d = new Date(at);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
}

function accuracy(correct: number, total: number): number {
  return total === 0 ? 0 : correct / total;
}

export interface AnalyticsExtras {
  completion?: { courses: number; lessons: number; completed_lessons: number };
  media?: { videos: number; podcasts: number; total_duration_ms: number; total_bytes: number };
}

export function buildMasteryAnalytics(
  canvasId: string,
  rows: AttemptRow[],
  mastery: { concept: string; due_at: number; times_reviewed: number }[],
  now = Date.now(),
  extras: AnalyticsExtras = {},
): MasteryAnalytics {
  const clean = rows
    .filter((r) => r.concept.trim().length > 0)
    .map((r) => ({ ...r, concept: r.concept.trim().toLowerCase() }))
    .sort((a, b) => a.at - b.at);

  const byConcept = new Map<string, AttemptRow[]>();
  for (const row of clean) {
    const list = byConcept.get(row.concept) ?? [];
    list.push(row);
    byConcept.set(row.concept, list);
  }

  const masteryByConcept = new Map(mastery.map((m) => [m.concept, m]));
  const objectives: MasteryObjective[] = [...byConcept.entries()]
    .map(([concept, attempts]) => {
      const correct = attempts.filter((a) => a.correct).length;
      const partial = attempts.filter((a) => !a.correct && a.partial).length;
      const m = masteryByConcept.get(concept);
      return {
        concept,
        attempts: attempts.length,
        correct,
        partial,
        accuracy: accuracy(correct, attempts.length),
        due_at: m?.due_at ?? null,
        times_reviewed: m?.times_reviewed ?? 0,
        last_attempt_at: attempts.at(-1)?.at ?? null,
      };
    })
    .sort((a, b) => a.accuracy - b.accuracy || b.attempts - a.attempts);

  function retention(days: number) {
    let eligible = 0;
    let correct = 0;
    for (const attempts of byConcept.values()) {
      const first = attempts[0]!.at;
      for (const a of attempts.slice(1)) {
        if (a.at - first >= days * DAY) {
          eligible += 1;
          if (a.correct) correct += 1;
        }
      }
    }
    return { days, eligible, correct, rate: eligible === 0 ? null : accuracy(correct, eligible) };
  }

  const currentWeek = weekStart(now);
  const trend = Array.from({ length: 6 }, (_, i) => {
    const start = currentWeek - (5 - i) * WEEK;
    const inWeek = clean.filter((r) => r.at >= start && r.at < start + WEEK);
    const correct = inWeek.filter((r) => r.correct).length;
    return { week_start: start, attempts: inWeek.length, correct, accuracy: accuracy(correct, inWeek.length) };
  });

  const correctTotal = clean.filter((r) => r.correct).length;
  const partialTotal = clean.filter((r) => !r.correct && r.partial).length;

  // Days from first attempt to first fully correct attempt, per concept; median.
  const durations: number[] = [];
  for (const attempts of byConcept.values()) {
    const first = attempts[0]!;
    const firstCorrect = attempts.find((a) => a.correct);
    if (firstCorrect) durations.push((firstCorrect.at - first.at) / DAY);
  }
  durations.sort((a, b) => a - b);
  const medianDays = durations.length
    ? durations.length % 2
      ? durations[Math.floor(durations.length / 2)]!
      : (durations[durations.length / 2 - 1]! + durations[durations.length / 2]!) / 2
    : null;

  const lessons = extras.completion?.lessons ?? 0;
  const doneLessons = extras.completion?.completed_lessons ?? 0;

  return {
    canvas_id: canvasId,
    generated_at: now,
    totals: {
      attempts: clean.length,
      correct: correctTotal,
      partial: partialTotal,
      accuracy: accuracy(correctTotal, clean.length),
    },
    objectives,
    completion: {
      courses: extras.completion?.courses ?? 0,
      lessons,
      completed_lessons: doneLessons,
      percent: lessons === 0 ? 0 : doneLessons / lessons,
    },
    time_to_mastery: { eligible_concepts: durations.length, median_days: medianDays },
    media: extras.media ?? { videos: 0, podcasts: 0, total_duration_ms: 0, total_bytes: 0 },
    retention: { d7: retention(7), d30: retention(30) },
    trend,
    weak_spots: objectives.filter((o) => o.attempts >= 2 && o.accuracy < 0.7).slice(0, 6),
  };
}
