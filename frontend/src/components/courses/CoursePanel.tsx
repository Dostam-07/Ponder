import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CONTENT_LANGUAGES, type ContentLanguage, type CoursePlan, type Lesson, type LessonAccess } from "@canvas-learn/shared";
import { api } from "../../lib/api";
import { CloseIcon, PlusIcon, SaveIcon, TrashIcon } from "../ui/Icons";
import { PlanEditor } from "./PlanEditor";
import { LessonReader } from "./LessonReader";
import type { VideoAskPayload } from "../media/VideoPlayer";

interface Props {
  open: boolean;
  onClose: () => void;
  canvasId: string;
  onAsk: (payload: VideoAskPayload) => void;
}

type View = { kind: "list" } | { kind: "plan" } | { kind: "course"; id: string } | { kind: "lesson"; courseId: string; lessonId: string };

/** One sentence naming every unsatisfied prerequisite, for tooltips. */
function lockText(access?: LessonAccess): string {
  if (!access) return "";
  if (access.blockers.length === 0) {
    return `Finish “${access.blocked_by?.title ?? "the previous lesson"}” first, or open anyway`;
  }
  const needs = access.blockers
    .map((b) =>
      b.reason === "mastery"
        ? `a correct “${b.missing_concepts.join("”, “")}” answer on “${b.title}”`
        : `“${b.title}” finished`,
    )
    .join(" and ");
  return `Requires ${needs}, or open anyway`;
}

const STATUS_LABEL: Record<Lesson["status"], string> = {
  planned: "Not written",
  generating: "Writing",
  ready: "Ready",
  failed: "Failed",
};

function lessonDot(status: Lesson["status"]): string {
  if (status === "ready") return "bg-success-500/70";
  if (status === "generating") return "bg-spark-500";
  if (status === "failed") return "bg-danger-500/70";
  return "bg-ink-600";
}

/**
 * Courses for one workspace: draft a plan from what this workspace already knows,
 * approve it, then read the lessons it produces.
 *
 * Isolation is structural, not cosmetic: every call carries this canvas id and
 * another workspace's course is a 404.
 */
export function CoursePanel({ open, onClose, canvasId, onAsk }: Props) {
  const qc = useQueryClient();
  const [view, setView] = useState<View>({ kind: "list" });
  const [topic, setTopic] = useState("");
  const [sourceId, setSourceId] = useState("");
  const [plan, setPlan] = useState<CoursePlan | null>(null);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [packageNote, setPackageNote] = useState("");
  const [importing, setImporting] = useState(false);
  const packageInput = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  const seenDone = useRef<Set<string>>(new Set());
  const draftAbort = useRef<AbortController | null>(null);
  const [draftSeconds, setDraftSeconds] = useState(0);

  const courseId = view.kind === "course" ? view.id : view.kind === "lesson" ? view.courseId : null;

  const languageQ = useQuery({
    queryKey: ["language", canvasId],
    queryFn: () => api.language(canvasId),
    enabled: open,
  });
  const language = languageQ.data?.language ?? "en";
  const setLanguage = useMutation({
    mutationFn: (next: ContentLanguage) => api.setLanguage(canvasId, next),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["language", canvasId] }),
  });
  const coursesQ = useQuery({
    queryKey: ["courses", canvasId],
    queryFn: () => api.courses(canvasId),
    enabled: open,
  });
  const courseQ = useQuery({
    queryKey: ["course", canvasId, courseId],
    queryFn: () => api.course(courseId!, canvasId),
    enabled: open && Boolean(courseId),
  });
  const accessQ = useQuery({
    queryKey: ["course-access", canvasId, courseId],
    queryFn: () => api.courseAccess(courseId!, canvasId),
    enabled: open && Boolean(courseId),
  });
  const accessById = new Map((accessQ.data?.lessons ?? []).map((a) => [a.lesson_id, a]));
  const unlock = useMutation({
    mutationFn: (lessonId: string) => api.unlockLesson(lessonId, canvasId),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["course-access", canvasId, courseId] });
      if (courseId) setView({ kind: "lesson", courseId, lessonId: res.lesson_id });
    },
    onError: (e: Error) => setError(e.message),
  });
  const citationsQ = useQuery({
    queryKey: ["course-citations", canvasId, courseId],
    queryFn: () => api.courseCitations(courseId!, canvasId),
    enabled: open && Boolean(courseId),
  });
  const materialsQ = useQuery({
    queryKey: ["materials", canvasId],
    queryFn: () => api.materials(canvasId),
    enabled: open && view.kind === "plan" && !plan,
  });
  const jobsQ = useQuery({
    queryKey: ["jobs", canvasId],
    queryFn: () => api.jobs(canvasId),
    enabled: open,
    refetchInterval: open ? 1500 : false,
  });

  useEffect(() => {
    if (!open) {
      setView({ kind: "list" });
      setPlan(null);
      setError("");
      setConfirmDelete(false);
    }
  }, [open]);

  // Any finished generation is one signal to refresh the course the user is reading.
  useEffect(() => {
    let refresh = false;
    for (const job of jobsQ.data ?? []) {
      if (job.state === "succeeded" && !seenDone.current.has(job.id)) {
        seenDone.current.add(job.id);
        refresh = true;
      }
    }
    if (refresh) {
      void qc.invalidateQueries({ queryKey: ["courses", canvasId] });
      void qc.invalidateQueries({ queryKey: ["course", canvasId] });
      void qc.invalidateQueries({ queryKey: ["course-citations", canvasId] });
      void qc.invalidateQueries({ queryKey: ["lesson", canvasId] });
    }
  }, [jobsQ.data, qc, canvasId]);

  const draft = useMutation({
    mutationFn: () => {
      const ctrl = new AbortController();
      draftAbort.current = ctrl;
      return api.draftCoursePlan(canvasId, { topic: topic.trim() || undefined, source_id: sourceId || undefined }, ctrl.signal);
    },
    onSuccess: (res) => {
      setError("");
      setPlan(res.plan);
    },
    onError: (e: Error) => {
      setError(e.name === "AbortError" ? "Plan cancelled." : e.message);
    },
    onSettled: () => {
      draftAbort.current = null;
    },
  });
  // Elapsed seconds, so a slow model looks slow instead of frozen.
  useEffect(() => {
    if (!draft.isPending) {
      setDraftSeconds(0);
      return;
    }
    const started = Date.now();
    const t = setInterval(() => setDraftSeconds(Math.round((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft.isPending]);

  const create = useMutation({
    mutationFn: (p: CoursePlan) => api.createCourse(canvasId, p, sourceId || null),
    onSuccess: (res) => {
      setPlan(null);
      setTopic("");
      setError("");
      void qc.invalidateQueries({ queryKey: ["courses", canvasId] });
      void qc.invalidateQueries({ queryKey: ["course", canvasId] });
      setView({ kind: "course", id: res.course.id });
    },
    onError: (e: Error) => setError(e.message),
  });
  const generate = useMutation({
    mutationFn: (id: string) => api.generateCourse(id, canvasId),
    onSuccess: () => {
      setError("");
      void qc.invalidateQueries({ queryKey: ["jobs", canvasId] });
      void qc.invalidateQueries({ queryKey: ["course", canvasId] });
    },
    onError: (e: Error) => setError(e.message),
  });
  const writeOne = useMutation({
    mutationFn: (lessonId: string) => api.generateLesson(lessonId, canvasId),
    onSuccess: () => {
      setError("");
      void qc.invalidateQueries({ queryKey: ["jobs", canvasId] });
      void qc.invalidateQueries({ queryKey: ["course", canvasId] });
    },
    onError: (e: Error) => setError(e.message),
  });
  const backfill = useMutation({
    mutationFn: (id: string) => api.backfillCitations(canvasId, { course_id: id }),
    onSuccess: () => {
      setError("");
      void qc.invalidateQueries({ queryKey: ["jobs", canvasId] });
    },
    onError: (e: Error) => setError(e.message),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => api.cancelJob(id, canvasId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["jobs", canvasId] }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteCourse(id, canvasId),
    onSuccess: () => {
      setConfirmDelete(false);
      void qc.invalidateQueries({ queryKey: ["courses", canvasId] });
      setView({ kind: "list" });
    },
    onError: (e: Error) => setError(e.message),
  });

  const course = courseQ.data?.course ?? null;
  const jobs = jobsQ.data ?? [];

  const activeCourseJob = useMemo(
    () =>
      jobs.find(
        (j) =>
          j.kind === "generate_course" &&
          (j.state === "queued" || j.state === "running") &&
          (!course || j.target_id === course.id),
      ) ?? null,
    [jobs, course],
  );
  const activeBackfill = useMemo(
    () =>
      jobs.find(
        (j) => j.kind === "backfill_citations" && (j.state === "queued" || j.state === "running") && (!course || j.target_id === course.id),
      ) ?? null,
    [jobs, course],
  );
  const lastBackfill = useMemo(
    () => jobs.find((j) => j.kind === "backfill_citations" && j.state === "succeeded" && (!course || j.target_id === course.id)) ?? null,
    [jobs, course],
  );
  const failedCourseJob = useMemo(
    () =>
      jobs.find((j) => j.kind === "generate_course" && (j.state === "failed" || j.state === "cancelled") && (!course || j.target_id === course.id)) ??
      null,
    [jobs, course],
  );

  const flatLessons: Lesson[] = useMemo(
    () => (course ? course.modules.flatMap((m) => m.lessons) : []),
    [course],
  );

  if (!open) return null;

  const pendingCount = flatLessons.filter((l) => l.status === "planned" || l.status === "failed").length;
  const readyCount = flatLessons.filter((l) => l.status === "ready").length;
  const doneCount = flatLessons.filter((l) => l.progress?.completed_at).length;

  const closePlan = () => {
    setPlan(null);
    setError("");
    setView({ kind: "list" });
  };

  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Courses">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside className="absolute right-0 top-0 h-full w-full max-w-lg popover-surface p-5 overflow-y-auto animate-slide-in">
        <div className="flex items-start justify-between gap-3 mb-1">
          <h2 className="text-sm font-medium text-ink-100">
            {view.kind === "lesson" ? "Lesson" : view.kind === "course" || view.kind === "plan" ? "Course" : "Courses"}
          </h2>
          <button className="btn-ghost !p-1.5" onClick={onClose} title="Close" aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        {view.kind === "lesson" && course && (
          <div className="mt-3">
            <LessonReader
              canvasId={canvasId}
              lessonId={view.lessonId}
              onBack={() => setView({ kind: "course", id: view.courseId })}
              hasNext={flatLessons.findIndex((l) => l.id === view.lessonId) < flatLessons.length - 1}
              onNext={() => {
                const i = flatLessons.findIndex((l) => l.id === view.lessonId);
                const next = flatLessons[i + 1];
                if (next) setView({ kind: "lesson", courseId: view.courseId, lessonId: next.id });
              }}
              onAsk={onAsk}
              onOpenLesson={(id) => setView({ kind: "lesson", courseId: view.courseId, lessonId: id })}
            />
          </div>
        )}

        {view.kind === "plan" && (
          <div className="mt-3">
            {!plan ? (
              <>
                <p className="text-xs text-ink-400 mb-3">
                  A course is built from this workspace only. Optionally say what to focus on, and pick a source if you want the
                  lessons to lean on one.
                </p>
                <label className="block mb-2">
                  <span className="field-label">What do you want to learn? (optional)</span>
                  <input
                    className="w-full mt-1 bg-ink-900 border border-ink-700 rounded-lg text-xs text-ink-100 px-2.5 py-2"
                    value={topic}
                    maxLength={300}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="e.g. the intuition behind photosynthesis"
                  />
                </label>
                <label className="block mb-3">
                  <span className="field-label">Source (optional)</span>
                  <select
                    className="w-full mt-1 bg-ink-900 border border-ink-700 rounded-lg text-xs text-ink-100 px-2.5 py-2"
                    value={sourceId}
                    onChange={(e) => setSourceId(e.target.value)}
                  >
                    <option value="">Everything in this workspace</option>
                    {(materialsQ.data ?? []).map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title.slice(0, 80)}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="btn-primary !text-xs w-full" onClick={() => draft.mutate()} disabled={draft.isPending}>
                  {draft.isPending ? `Drafting a plan… ${draftSeconds}s` : "Draft a plan"}
                </button>
                <button
                  className="btn-ghost !text-xs w-full mt-2"
                  onClick={() => {
                    if (draft.isPending) {
                      draftAbort.current?.abort();
                      return;
                    }
                    closePlan();
                  }}
                >
                  {draft.isPending ? "Cancel drafting" : "Cancel"}
                </button>
                {draft.isPending && (
                  <p className="text-micro text-ink-500 mt-2">
                    A first plan usually takes 10-40 seconds on a local model, longer on a free remote one.
                  </p>
                )}
                {error && (
                  <p role="alert" className="text-micro text-danger-400 mt-2">
                    {error}
                  </p>
                )}
              </>
            ) : (
              <PlanEditor
                plan={plan}
                onChange={setPlan}
                onCancel={closePlan}
                onSubmit={() => create.mutate(plan)}
                saving={create.isPending}
                error={error}
              />
            )}
          </div>
        )}

        {view.kind === "course" && courseId && (
          <div className="mt-3">
            {courseQ.isLoading && <p className="status-text text-xs">Loading course…</p>}
            {courseQ.isError && (
              <p role="alert" className="text-xs text-danger-400">
                {(courseQ.error as Error).message}
              </p>
            )}
            {course && (
              <>
                <button className="text-micro text-ink-400 hover:text-ink-200" onClick={() => setView({ kind: "list" })}>
                  ← Courses
                </button>
                <h3 className="text-sm font-medium text-ink-100 mt-2">{course.title}</h3>
                <p className="mt-1 text-body-sm leading-relaxed text-ink-300">{course.goal}</p>
                <p className="text-micro text-ink-500 mt-1">
                  {readyCount}/{flatLessons.length} lessons written · {doneCount} completed
                </p>
                {citationsQ.data && citationsQ.data.totals.blocks > 0 && (
                  <details className="mt-1.5 text-micro text-ink-500">
                    <summary className="cursor-pointer hover:text-ink-300 select-none">
                      Citations: {citationsQ.data.totals.cited} of {citationsQ.data.totals.blocks} blocks traced to a source
                      {citationsQ.data.totals.unsourced > 0 ? ` · ${citationsQ.data.totals.unsourced} unsourced` : ""}
                    </summary>
                    <ul className="mt-1 space-y-1">
                      {citationsQ.data.lessons.map((l) => (
                        <li key={l.lesson_id} className="flex justify-between gap-2">
                          <span className="truncate">{l.title}</span>
                          <span className="shrink-0 tabular-nums">
                            {l.cited_blocks}/{l.total_blocks}
                            {l.unsourced_blocks > 0 ? ` · ${l.unsourced_blocks} unsourced` : ""}
                          </span>
                        </li>
                      ))}
                    </ul>
                    {citationsQ.data.materials.length > 0 && (
                      <p className="mt-1">Used: {citationsQ.data.materials.map((m) => `${m.title} (${m.citations})`).join(", ")}</p>
                    )}
                  </details>
                )}

                {readyCount > 0 && (citationsQ.data?.totals.unsourced ?? 0) > 0 && (
                  <div className="mt-1.5">
                    <button
                      className="text-micro text-spark-400 hover:text-spark-300 disabled:text-ink-600"
                      onClick={() => backfill.mutate(course.id)}
                      disabled={backfill.isPending || Boolean(activeBackfill)}
                      title="Match existing lesson blocks to indexed passages without rewriting the prose"
                    >
                      {activeBackfill ? `Tracing existing lessons… ${activeBackfill.progress}%` : "Trace citations for existing lessons"}
                    </button>
                    {lastBackfill && !activeBackfill && (
                      <p className="text-micro text-ink-500 mt-0.5">
                        {(() => {
                          const r = (lastBackfill.result ?? {}) as { updated?: number; no_source?: number };
                          if ((r.updated ?? 0) === 0 && (r.no_source ?? 0) > 0) return "No indexed source yet - add a source and index it first.";
                          if ((r.updated ?? 0) === 0) return "Nothing left to trace.";
                          return `Traced citations on ${r.updated} lesson${r.updated === 1 ? "" : "s"}.`;
                        })()}
                      </p>
                    )}
                  </div>
                )}

                {activeCourseJob && (
                  <div className="mt-3 border border-ink-700 rounded-lg p-3 bg-ink-850/60" aria-live="polite">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs text-ink-200">{activeCourseJob.stage || "Writing lessons"}</p>
                      <span className="text-micro tabular-nums text-ink-400">{activeCourseJob.progress}%</span>
                    </div>
                    <div className="mt-2 h-1.5 rounded-full bg-ink-700 overflow-hidden" role="progressbar" aria-valuenow={activeCourseJob.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Course progress">
                      <div className="h-full bg-spark-500 transition-[width] duration-300" style={{ width: `${activeCourseJob.progress}%` }} />
                    </div>
                    <button className="text-micro text-ink-400 hover:text-danger-400 mt-2" onClick={() => cancel.mutate(activeCourseJob.id)}>
                      Cancel
                    </button>
                  </div>
                )}

                {!activeCourseJob && pendingCount > 0 && (
                  <div className="mt-3">
                    <button className="btn-primary !text-xs" onClick={() => generate.mutate(course.id)} disabled={generate.isPending}>
                      {generate.isPending ? "Starting…" : `Write ${pendingCount} lesson${pendingCount === 1 ? "" : "s"}`}
                    </button>
                    {failedCourseJob?.error && <p className="text-micro text-danger-400 mt-1">{failedCourseJob.error}</p>}
                  </div>
                )}

                <div className="mt-4 space-y-3">
                  {course.modules.map((mod) => (
                    <section key={mod.id}>
                      <p className="text-micro uppercase tracking-wider text-ink-500 mb-1">{mod.title}</p>
                      <ul className="space-y-1.5">
                        {mod.lessons.map((lesson) => {
                          const canOpen = lesson.status === "ready";
                          const access = accessById.get(lesson.id);
                          const locked = canOpen && access?.locked === true;
                          return (
                            <li key={lesson.id} className="border border-ink-700 rounded-lg bg-ink-850/60">
                              <div className="flex items-center gap-2 px-3 py-2">
                                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${lessonDot(lesson.status)}`} aria-hidden="true" />
                                <button
                                  className="min-w-0 flex-1 truncate text-left text-sm text-ink-100 hover:text-spark-300 disabled:hover:text-ink-100"
                                  onClick={() => canOpen && !locked && setView({ kind: "lesson", courseId: course.id, lessonId: lesson.id })}
                                  disabled={!canOpen || locked}
                                  title={
                                    locked ? lockText(access) : canOpen
                                        ? "Read this lesson"
                                        : STATUS_LABEL[lesson.status]
                                  }
                                >
                                  {lesson.title}
                                </button>
                                {locked && (
                                  <button
                                    className="text-micro text-ink-400 hover:text-spark-300 underline shrink-0"
                                    onClick={() => unlock.mutate(lesson.id)}
                                    disabled={unlock.isPending}
                                    title={lockText(access)}
                                  >
                                    Open anyway
                                  </button>
                                )}
                                {lesson.progress?.completed_at && <span className="text-micro text-success-400">done</span>}
                                <span className="text-micro text-ink-500 tabular-nums">{lesson.est_minutes}m</span>
                                {(lesson.status === "planned" || lesson.status === "failed") && (
                                  <button
                                    className="text-micro text-spark-400 hover:text-spark-300"
                                    onClick={() => writeOne.mutate(lesson.id)}
                                    disabled={writeOne.isPending}
                                  >
                                    {lesson.status === "failed" ? "Retry" : "Write"}
                                  </button>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))}
                </div>

                {error && (
                  <p role="alert" className="text-micro text-danger-400 mt-3">
                    {error}
                  </p>
                )}

                <div className="mt-5 pt-3 border-t border-ink-700 flex items-center gap-3">
                  {confirmDelete ? (
                    <>
                      <button className="text-micro text-danger-400 hover:text-danger-300" onClick={() => remove.mutate(course.id)}>
                        Delete course and its lessons
                      </button>
                      <button className="text-micro text-ink-400 hover:text-ink-200" onClick={() => setConfirmDelete(false)}>
                        Keep it
                      </button>
                    </>
                  ) : (
                    <button className="inline-flex items-center gap-1 text-micro text-ink-500 hover:text-danger-400" onClick={() => setConfirmDelete(true)}>
                      <TrashIcon className="w-3 h-3" /> Delete course
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {view.kind === "list" && (
          <div className="mt-3">
            <p className="text-xs text-ink-400 mb-3">
              Build a short course from this workspace's answers and sources, then read it lesson by lesson. Lessons never
              cross into another workspace.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                className="inline-flex items-center gap-1.5 btn-primary !text-xs"
                onClick={() => {
                  setPlan(null);
                  setError("");
                  setView({ kind: "plan" });
                }}
              >
                <PlusIcon className="w-3.5 h-3.5" /> New course
              </button>
              <button
                className="inline-flex items-center gap-1.5 btn-ghost !text-xs"
                disabled={importing}
                onClick={() => packageInput.current?.click()}
              >
                <SaveIcon className="w-3.5 h-3.5" /> {importing ? "Importing…" : "Import package"}
              </button>
              <input
                ref={packageInput}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  setError("");
                  setPackageNote("");
                  if (file.size > 150_000_000) {
                    setError("That package is larger than 150 MB.");
                    return;
                  }
                  setImporting(true);
                  try {
                    const buf = await file.arrayBuffer();
                    let binary = "";
                    const bytes = new Uint8Array(buf);
                    for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]!);
                    const result = await api.importCoursePackage(canvasId, file.name, btoa(binary));
                    await qc.invalidateQueries({ queryKey: ["courses", canvasId] });
                    setPackageNote(
                      `${result.title}: ${result.lessons} lessons, ${result.sources} new sources, ${result.media} media files.`,
                    );
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Import failed");
                  } finally {
                    setImporting(false);
                  }
                }}
              />
            </div>
            <label className="mt-3 flex items-center gap-2 text-micro text-ink-400">
              Content language
              <select
                className="input !py-1 !text-micro"
                value={language}
                onChange={(e) => setLanguage.mutate(e.target.value as ContentLanguage)}
                aria-label="Content language for generated lessons and scripts"
              >
                {CONTENT_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <p className="mt-1 text-micro text-ink-500">
              New course plans, lessons, videos and podcasts are written in this language. Quoted sources stay in their original words.
            </p>
            {packageNote && <p role="status" className="mt-2 text-micro text-success-300">{packageNote}</p>}

            <section className="mt-4">
              <p className="text-micro uppercase tracking-wider text-ink-400 mb-2">This workspace</p>
              {coursesQ.isLoading ? (
                <p className="status-text text-xs">Loading courses…</p>
              ) : (coursesQ.data?.courses.length ?? 0) === 0 ? (
                <p className="text-xs text-ink-400">No course yet.</p>
              ) : (
                <ul className="space-y-2">
                  {(coursesQ.data?.courses ?? []).map((c) => (
                    <li key={c.id} className="border border-ink-700 rounded-lg p-3 bg-ink-850/60">
                      <div className="flex items-start gap-2">
                        <button
                          className="text-left flex-1 min-w-0"
                          onClick={() => {
                            setError("");
                            setView({ kind: "course", id: c.id });
                          }}
                        >
                          <p className="text-xs text-ink-100 truncate">{c.title}</p>
                          <p className="text-micro text-ink-500 mt-0.5">
                            {c.ready_count}/{c.lesson_count} lessons written · {c.completed_count} completed · {c.status}
                          </p>
                        </button>
                        <a
                          className="btn-ghost !text-micro inline-flex items-center gap-1 shrink-0"
                          href={api.coursePackageUrl(c.id, canvasId)}
                          download
                          title="Download this course as a package"
                        >
                          <SaveIcon className="w-3 h-3" /> Export
                        </a>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {error && (
              <p role="alert" className="text-micro text-danger-400 mt-3">
                {error}
              </p>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
