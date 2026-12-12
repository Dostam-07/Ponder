import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useActiveWorkspace } from "../hooks/useActiveWorkspace";
import { WorkspaceSelect } from "../components/ui/WorkspaceSelect";
import { GraphIcon } from "../components/ui/Icons";
import type { MasteryAnalytics } from "@canvas-learn/shared";

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

function duration(ms: number): string {
  if (ms <= 0) return "0 min";
  const mins = Math.round(ms / 60000);
  return mins < 60 ? `${mins} min` : `${(mins / 60).toFixed(1)} h`;
}

/** CSV export: one row per metric, from the same numbers the page shows. */
function exportCsv(data: MasteryAnalytics, canvasTitle: string) {
  const rows: string[][] = [["section", "metric", "value"]];
  const add = (section: string, metric: string, value: string | number) => rows.push([section, metric, String(value)]);
  add("summary", "workspace", canvasTitle);
  add("summary", "generated_at", new Date(data.generated_at).toISOString());
  add("totals", "attempts", data.totals.attempts);
  add("totals", "correct", data.totals.correct);
  add("totals", "partial", data.totals.partial);
  add("totals", "accuracy", data.totals.accuracy.toFixed(4));
  add("completion", "courses", data.completion.courses);
  add("completion", "lessons", data.completion.lessons);
  add("completion", "completed_lessons", data.completion.completed_lessons);
  add("completion", "percent", data.completion.percent.toFixed(4));
  add("retention", "d7_rate", data.retention.d7.rate === null ? "" : data.retention.d7.rate.toFixed(4));
  add("retention", "d7_eligible", data.retention.d7.eligible);
  add("retention", "d30_rate", data.retention.d30.rate === null ? "" : data.retention.d30.rate.toFixed(4));
  add("retention", "d30_eligible", data.retention.d30.eligible);
  add("time_to_mastery", "eligible_concepts", data.time_to_mastery.eligible_concepts);
  add("time_to_mastery", "median_days", data.time_to_mastery.median_days === null ? "" : data.time_to_mastery.median_days.toFixed(2));
  add("media", "videos", data.media.videos);
  add("media", "podcasts", data.media.podcasts);
  add("media", "total_duration_ms", data.media.total_duration_ms);
  add("media", "total_bytes", data.media.total_bytes);
  for (const o of data.objectives) {
    add(`objective:${o.concept}`, "attempts", o.attempts);
    add(`objective:${o.concept}`, "accuracy", o.accuracy.toFixed(4));
    add(`objective:${o.concept}`, "due_at", o.due_at === null ? "" : new Date(o.due_at).toISOString());
  }
  for (const t of data.trend) add(`week:${new Date(t.week_start).toISOString().slice(0, 10)}`, "accuracy", t.accuracy.toFixed(4));
  const csv = rows.map((r) => r.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `ponder-progress-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function dueLabel(at: number | null, now: number): string {
  if (at === null) return "No schedule yet";
  const days = Math.round((at - now) / 86_400_000);
  if (days < 0) return "Due now";
  return days === 0 ? "Due today" : `In ${days} day${days === 1 ? "" : "s"}`;
}

/**
 * Mastery analytics (P1.6): every number comes from stored practice, checkpoint
 * and exam attempts in this workspace. Definitions are printed under the cards
 * so retention and weak spots cannot be read as guesses.
 */
export function ProgressPage() {
  const { canvases, canvasId, setCanvasId } = useActiveWorkspace();
  const analytics = useQuery({
    queryKey: ["mastery-analytics", canvasId],
    queryFn: () => api.masteryAnalytics(canvasId!),
    enabled: !!canvasId,
    staleTime: 30_000,
  });
  const history = useQuery({
    queryKey: ["exam-results", canvasId],
    queryFn: () => api.examResults(canvasId!),
    enabled: !!canvasId,
  });

  const data = analytics.data;
  const now = data?.generated_at ?? Date.now();
  const recent = (history.data?.results ?? []).slice(-4).reverse();

  return (
    <div className="workspace-page" data-page="progress">
      <div className="page-container">
        <header className="page-header">
          <div>
            <p className="page-eyebrow">Measure what stuck</p>
            <h1 className="page-title">Progress</h1>
            <p className="page-description">
              Accuracy, retention and weak spots for this workspace, derived only from practice, checkpoints and exams you answered.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <WorkspaceSelect canvases={canvases} value={canvasId} onChange={setCanvasId} label="Workspace shown in progress" />
            <button
              className="btn-secondary !min-h-9 !px-3 !py-1.5 text-caption"
              onClick={() => data && exportCsv(data, canvases.find((c) => c.id === canvasId)?.title ?? "")}
              disabled={!data}
              title="Download every number on this page as CSV"
            >
              Export CSV
            </button>
          </div>
        </header>

        {analytics.isError && <p role="alert" className="settings-notice is-error">Could not load progress. Refresh to try again.</p>}

        {!canvasId && !analytics.isLoading ? (
          <p className="status-text">Create a workspace to see progress.</p>
        ) : analytics.isLoading ? (
          <p className="status-text">Counting your attempts...</p>
        ) : !data || data.totals.attempts === 0 ? (
          <div className="node-card mt-16 flex flex-col items-center px-8 py-16 text-center">
            <GraphIcon className="ponder-mark mark-glow mb-4 h-10 w-10" aria-hidden="true" />
            <p className="text-base font-medium text-ink-200">No graded attempts yet.</p>
            <p className="mt-1.5 max-w-md text-caption text-ink-400">
              Practice a concept, answer a lesson checkpoint, take a test or finish a spoken recall round. Each graded answer lands here.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="node-card p-4">
                <p className="text-micro uppercase tracking-[0.1em] text-ink-400">Accuracy</p>
                <p className="mt-1 text-2xl font-semibold text-ink-100">{pct(data.totals.accuracy)}</p>
                <p className="mt-0.5 text-caption text-ink-400">
                  {data.totals.correct} correct, {data.totals.partial} partial, {data.totals.attempts} attempts
                </p>
              </div>
              <div className="node-card p-4">
                <p className="text-micro uppercase tracking-[0.1em] text-ink-400">7-day retention</p>
                <p className="mt-1 text-2xl font-semibold text-ink-100">{data.retention.d7.rate === null ? "Not yet" : pct(data.retention.d7.rate)}</p>
                <p className="mt-0.5 text-caption text-ink-400">
                  {data.retention.d7.eligible === 0
                    ? "Needs an answer at least 7 days after the first one"
                    : `${data.retention.d7.correct} of ${data.retention.d7.eligible} later attempts correct`}
                </p>
              </div>
              <div className="node-card p-4">
                <p className="text-micro uppercase tracking-[0.1em] text-ink-400">30-day retention</p>
                <p className="mt-1 text-2xl font-semibold text-ink-100">{data.retention.d30.rate === null ? "Not yet" : pct(data.retention.d30.rate)}</p>
                <p className="mt-0.5 text-caption text-ink-400">
                  {data.retention.d30.eligible === 0
                    ? "Needs an answer at least 30 days after the first one"
                    : `${data.retention.d30.correct} of ${data.retention.d30.eligible} later attempts correct`}
                </p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="node-card p-4">
                <p className="text-micro uppercase tracking-[0.1em] text-ink-400">Course completion</p>
                <p className="mt-1 text-2xl font-semibold text-ink-100">{pct(data.completion.percent)}</p>
                <p className="mt-0.5 text-caption text-ink-400">
                  {data.completion.completed_lessons} of {data.completion.lessons} lessons in {data.completion.courses} course
                  {data.completion.courses === 1 ? "" : "s"}
                </p>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-ink-800" aria-hidden="true">
                  <div className="h-full rounded-full bg-spark-500/70" style={{ width: `${Math.round(data.completion.percent * 100)}%` }} />
                </div>
              </div>
              <div className="node-card p-4">
                <p className="text-micro uppercase tracking-[0.1em] text-ink-400">Time to mastery</p>
                <p className="mt-1 text-2xl font-semibold text-ink-100">
                  {data.time_to_mastery.median_days === null ? "Not yet" : `${data.time_to_mastery.median_days.toFixed(1)} d`}
                </p>
                <p className="mt-0.5 text-caption text-ink-400">
                  Median days from first attempt to first correct answer
                  {data.time_to_mastery.eligible_concepts > 0 ? ` (${data.time_to_mastery.eligible_concepts} concepts)` : ""}
                </p>
              </div>
              <div className="node-card p-4">
                <p className="text-micro uppercase tracking-[0.1em] text-ink-400">Generated media</p>
                <p className="mt-1 text-2xl font-semibold text-ink-100">{data.media.videos + data.media.podcasts}</p>
                <p className="mt-0.5 text-caption text-ink-400">
                  {data.media.videos} video{data.media.videos === 1 ? "" : "s"}, {data.media.podcasts} podcast{data.media.podcasts === 1 ? "" : "s"} · {duration(data.media.total_duration_ms)}
                </p>
              </div>
            </div>

            <section className="node-card p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-body-sm font-semibold text-ink-100">Last six weeks</h2>
                <p className="text-micro text-ink-400">Bar height is accuracy that week; the number above is attempts.</p>
              </div>
              <div className="mt-3 flex items-end gap-2" role="img" aria-label="Weekly accuracy for the last six weeks">
                {data.trend.map((t) => (
                  <div key={t.week_start} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                    <span className="text-micro tabular-nums text-ink-400">{t.attempts || ""}</span>
                    <div className="flex h-24 w-full items-end rounded-md bg-ink-900">
                      <div
                        className="w-full rounded-md bg-spark-500/70"
                        style={{ height: `${Math.max(t.attempts ? t.accuracy * 100 : 0, t.attempts ? 6 : 0)}%` }}
                        title={`${new Date(t.week_start).toISOString().slice(0, 10)}: ${t.correct}/${t.attempts} correct`}
                      />
                    </div>
                    <span className="truncate text-micro text-ink-500">
                      {new Date(t.week_start).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <div className="grid gap-4 lg:grid-cols-2">
              <section className="node-card p-4">
                <h2 className="text-body-sm font-semibold text-ink-100">Weak spots</h2>
                <p className="mt-0.5 text-micro text-ink-400">At least two attempts and under 70% accuracy.</p>
                {data.weak_spots.length === 0 ? (
                  <p className="mt-3 text-caption text-ink-400">No repeated weak spots yet. One miss is not a pattern.</p>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {data.weak_spots.map((w) => (
                      <li key={w.concept} className="flex items-center justify-between gap-2 border-b border-ink-700/60 pb-1.5 last:border-0">
                        <span className="min-w-0 truncate text-caption text-ink-200">{w.concept}</span>
                        <span className="shrink-0 text-micro tabular-nums text-ink-400">
                          {pct(w.accuracy)} · {w.attempts} tries
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="node-card p-4">
                <h2 className="text-body-sm font-semibold text-ink-100">By concept</h2>
                <p className="mt-0.5 text-micro text-ink-400">Lowest accuracy first. Review timing comes from the spaced schedule.</p>
                <ul className="mt-2 space-y-2">
                  {data.objectives.slice(0, 8).map((o) => (
                    <li key={o.concept} className="flex items-center gap-2 border-b border-ink-700/60 pb-1.5 last:border-0">
                      <span className="min-w-0 flex-1 truncate text-caption text-ink-200">{o.concept}</span>
                      <span className="shrink-0 text-micro tabular-nums text-ink-300">{pct(o.accuracy)}</span>
                      <span className="w-20 shrink-0 text-right text-micro text-ink-500">{dueLabel(o.due_at, now)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>

            <section className="node-card p-4">
              <h2 className="text-body-sm font-semibold text-ink-100">Recent exam answers</h2>
              {recent.length === 0 ? (
                <p className="mt-2 text-caption text-ink-400">No exam answers stored yet. Take a test and the graded results stay here.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {recent.map((r) => (
                    <li key={r.id} className="border-b border-ink-700/60 pb-2 last:border-0">
                      <div className="flex items-start justify-between gap-2">
                        <p className="min-w-0 flex-1 truncate text-caption text-ink-200">{r.question || r.topic}</p>
                        <span
                          className={`shrink-0 rounded-full px-1.5 py-0.5 text-micro ${
                            r.correct ? "bg-success-500/20 text-success-400" : r.partial ? "bg-warning-500/20 text-warning-400" : "bg-danger-400/20 text-danger-400"
                          }`}
                        >
                          {r.correct ? "Strong" : r.partial ? "Partial" : "Needs review"}
                        </span>
                      </div>
                      {r.feedback && <p className="mt-0.5 text-micro text-ink-400">{r.feedback}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <p className="text-micro text-ink-500">
              Accuracy counts fully correct answers only. Retention compares later attempts with the first attempt at least 7 or 30 days
              earlier. Partial credit appears in exams and checkpoints but does not count as correct here.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
