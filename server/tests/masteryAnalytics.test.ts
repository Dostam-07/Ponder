import { describe, expect, it } from "vitest";
import { buildMasteryAnalytics, type AttemptRow } from "../src/pipeline/masteryAnalytics.js";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 15); // Monday
const canvas = "11111111-1111-4111-8111-111111111111";

function row(concept: string, at: number, correct: boolean, partial = false): AttemptRow {
  return { concept, at, correct, partial };
}

describe("mastery analytics", () => {
  it("is honest when there are no attempts", () => {
    const a = buildMasteryAnalytics(canvas, [], [], NOW);
    expect(a.totals).toEqual({ attempts: 0, correct: 0, partial: 0, accuracy: 0 });
    expect(a.objectives).toEqual([]);
    expect(a.retention.d7.rate).toBeNull();
    expect(a.trend).toHaveLength(6);
    expect(a.completion).toEqual({ courses: 0, lessons: 0, completed_lessons: 0, percent: 0 });
    expect(a.media).toEqual({ videos: 0, podcasts: 0, total_duration_ms: 0, total_bytes: 0 });
    expect(a.time_to_mastery).toEqual({ eligible_concepts: 0, median_days: null });
    expect(a.trend.every((t) => t.attempts === 0)).toBe(true);
  });

  it("computes accuracy per concept and merges case variants", () => {
    const a = buildMasteryAnalytics(
      canvas,
      [row("Diode", NOW - 5 * DAY, true), row("diode", NOW - 4 * DAY, false, true), row("diode", NOW - 3 * DAY, false)],
      [{ concept: "diode", due_at: NOW + DAY, times_reviewed: 3 }],
      NOW,
    );
    const diode = a.objectives.find((o) => o.concept === "diode")!;
    expect(diode.attempts).toBe(3);
    expect(diode.correct).toBe(1);
    expect(diode.partial).toBe(1);
    expect(diode.accuracy).toBeCloseTo(1 / 3, 5);
    expect(diode.due_at).toBe(NOW + DAY);
  });

  it("only counts retention attempts that are old enough", () => {
    const a = buildMasteryAnalytics(
      canvas,
      [
        row("diode", NOW - 40 * DAY, true),
        row("diode", NOW - 31 * DAY, true), // 9 days after first -> d7 eligible, d30 eligible
        row("diode", NOW - 33 * DAY, false), // 7 days after first -> d7 eligible, not d30
        row("diode", NOW - 39 * DAY, true), // 1 day after first -> not eligible
        row("diode", NOW - 9 * DAY, true), // 31 days after first -> d7 and d30 eligible
      ],
      [],
      NOW,
    );
    expect(a.retention.d7.eligible).toBe(3);
    expect(a.retention.d7.correct).toBe(2);
    expect(a.retention.d7.rate).toBeCloseTo(2 / 3, 5);
    expect(a.retention.d30.eligible).toBe(1);
    expect(a.retention.d30.rate).toBe(1);
  });

  it("returns six weekly buckets with real counts, oldest first", () => {
    const a = buildMasteryAnalytics(
      canvas,
      [row("a", NOW - 8 * DAY, true), row("a", NOW - 7 * DAY, false), row("b", NOW, true)],
      [],
      NOW,
    );
    expect(a.trend).toHaveLength(6);
    expect(a.trend.at(-1)!.attempts).toBe(1);
    expect(a.trend.at(-1)!.accuracy).toBe(1);
    expect(a.trend.reduce((n, t) => n + t.attempts, 0)).toBe(3);
  });

  it("reports median time to first correct answer and echoes completion/media totals", () => {
    const a = buildMasteryAnalytics(
      canvas,
      [
        row("a", NOW - 10 * DAY, false),
        row("a", NOW - 8 * DAY, true), // 2 days
        row("b", NOW - 10 * DAY, false),
        row("b", NOW - 4 * DAY, true), // 6 days
        row("c", NOW - 2 * DAY, true), // 0 days
      ],
      [],
      NOW,
      { completion: { courses: 2, lessons: 10, completed_lessons: 4 }, media: { videos: 1, podcasts: 2, total_duration_ms: 90_000, total_bytes: 1234 } },
    );
    expect(a.time_to_mastery.eligible_concepts).toBe(3);
    expect(a.time_to_mastery.median_days).toBeCloseTo(2, 5);
    expect(a.completion).toEqual({ courses: 2, lessons: 10, completed_lessons: 4, percent: 0.4 });
    expect(a.media).toEqual({ videos: 1, podcasts: 2, total_duration_ms: 90_000, total_bytes: 1234 });
  });

  it("lists weak spots only with enough evidence", () => {
    const a = buildMasteryAnalytics(
      canvas,
      [row("weak", NOW - DAY, false), row("weak", NOW - 2 * DAY, false), row("lucky", NOW - DAY, false), row("strong", NOW - DAY, true)],
      [],
      NOW,
    );
    expect(a.weak_spots.map((w) => w.concept)).toEqual(["weak"]);
  });
});
