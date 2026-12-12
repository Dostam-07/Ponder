import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CheckpointAttempt, Citation, LessonBlock, LessonRationale } from "@canvas-learn/shared";
import { api } from "../../lib/api";
import { PlayIcon, RefreshIcon } from "../ui/Icons";
import { VideoPlayer, type VideoAskPayload } from "../media/VideoPlayer";
import { CheckpointCard } from "../media/CheckpointCard";
import { SourceViewer } from "../thinking/SourceViewer";

interface Props {
  canvasId: string;
  lessonId: string;
  onBack: () => void;
  onNext: () => void;
  hasNext: boolean;
  onAsk: (payload: VideoAskPayload) => void;
  /** Jump to another lesson in the same course (prerequisite / what comes next). */
  onOpenLesson: (lessonId: string) => void;
}

/** Why this lesson is here, from the plan and its citations - nothing generated. */
function RationalePanel({ canvasId, lessonId, onOpenLesson }: { canvasId: string; lessonId: string; onOpenLesson: (id: string) => void }) {
  const q = useQuery({
    queryKey: ["rationale", canvasId, lessonId],
    queryFn: () => api.lessonRationale(lessonId, canvasId),
  });
  if (!q.data) return null;
  const r: LessonRationale = q.data;
  return (
    <details className="mt-3 rounded-lg border border-ink-700 bg-ink-850/50 px-3 py-2">
      <summary className="cursor-pointer text-micro font-semibold uppercase tracking-[0.12em] text-ink-400 select-none">
        Why this lesson · {r.position} of {r.total_lessons}
      </summary>
      <ul className="mt-2 space-y-1">
        {r.why.map((line) => (
          <li key={line} className="text-micro text-ink-300 leading-snug">
            · {line}
          </li>
        ))}
      </ul>
      {r.prerequisites.length > 0 && (
        <p className="text-micro text-ink-500 mt-2">
          Builds on:{" "}
          {r.prerequisites.map((l) => (
            <button key={l.id} className="text-spark-400 hover:text-spark-300 underline mr-1" onClick={() => onOpenLesson(l.id)}>
              {l.title}
              {l.complete ? " (done)" : ""}
            </button>
          ))}
        </p>
      )}
      {r.unlocks.length > 0 && (
        <p className="text-micro text-ink-500 mt-0.5">
          Next:{" "}
          {r.unlocks.map((l) => (
            <button key={l.id} className="text-spark-400 hover:text-spark-300 underline" onClick={() => onOpenLesson(l.id)}>
              {l.title}
            </button>
          ))}
        </p>
      )}
      {r.unsourced && <p className="text-micro text-warning-400/90 mt-1.5">No source passage supports this lesson yet.</p>}
    </details>
  );
}

function Block({ block }: { block: LessonBlock }) {
  switch (block.type) {
    case "heading":
      return <h2 className="lesson-h2">{block.text}</h2>;
    case "prose":
      return <p className="lesson-body mt-2.5 whitespace-pre-wrap">{block.text}</p>;
    case "example":
      return (
        <div className="mt-4 rounded-xl border border-ink-700 bg-ink-900/60 px-3.5 py-3">
          <p className="text-micro font-semibold uppercase tracking-[0.12em] text-ink-400">Example</p>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-ink-200">{block.text}</p>
        </div>
      );
    case "callout":
      return (
        <div className="mt-4 rounded-xl border border-spark-500/25 bg-spark-500/[0.07] px-3.5 py-3">
          <p className="text-micro font-semibold uppercase tracking-[0.12em] text-spark-400">Keep this</p>
          <p className="mt-1 whitespace-pre-wrap text-sm leading-7 text-ink-100">{block.text}</p>
        </div>
      );
    case "source":
      return (
        <figure className="mt-3 rounded-lg border border-ink-700 bg-ink-900/60 px-3 py-2">
          <blockquote className="text-sm italic leading-7 text-ink-200">“{block.quote}”</blockquote>
          <figcaption className="text-micro text-ink-500 mt-1">{block.label || "From this workspace's source"}</figcaption>
        </figure>
      );
    default:
      return null;
  }
}

/** The real passage a block was written from, collapsed until wanted. */
function CitationNote({ citation, onOpen }: { citation: Citation; onOpen: () => void }) {
  return (
    <details className="mt-1.5 text-micro text-ink-400">
      <summary className="cursor-pointer hover:text-ink-300 select-none">
        Source · {citation.material_title} · {citation.label || "passage"}
      </summary>
      <p className="mt-1 text-xs italic leading-relaxed text-ink-300">“{citation.quote}”</p>
      <p className="mt-0.5 text-micro tabular-nums text-ink-400">
        characters {citation.start_char}-{citation.end_char} of this source
      </p>
      <button className="mt-1 text-micro text-spark-400 underline hover:text-spark-300" onClick={onOpen}>
        Open in source
      </button>
    </details>
  );
}

/** One lesson: read it, complete it, continue, or watch it and ask about any moment. */
export function LessonReader({ canvasId, lessonId, onBack, onNext, hasNext, onAsk, onOpenLesson }: Props) {
  const qc = useQueryClient();
  const [error, setError] = useState("");
  const [viewer, setViewer] = useState<Citation | null>(null);
  const seenDone = useRef<Set<string>>(new Set());

  const lessonQ = useQuery({
    queryKey: ["lesson", canvasId, lessonId],
    queryFn: () => api.lesson(lessonId, canvasId),
  });
  const mediaQ = useQuery({ queryKey: ["media", canvasId], queryFn: () => api.media(canvasId) });
  const jobsQ = useQuery({
    queryKey: ["jobs", canvasId],
    queryFn: () => api.jobs(canvasId),
    refetchInterval: 1500,
  });

  const lesson = lessonQ.data?.lesson ?? null;
  const [gradedChecks, setGradedChecks] = useState<Record<number, CheckpointAttempt>>({});
  const checkpointQ = useQuery({
    queryKey: ["checkpoints", canvasId, "lesson", lessonId],
    queryFn: () => api.checkpointAttempts(canvasId, "lesson", lessonId),
    enabled: Boolean(lesson),
  });
  const attemptsByOrd = useMemo(() => {
    const map: Record<number, CheckpointAttempt> = {};
    for (const a of checkpointQ.data?.attempts ?? []) map[a.ord] = a;
    return { ...map, ...gradedChecks };
  }, [checkpointQ.data, gradedChecks]);

  const videoJob = useMemo(
    () =>
      (jobsQ.data ?? []).find((j) => j.kind === "video_explain" && j.target_id === lessonId) ?? null,
    [jobsQ.data, lessonId],
  );
  const activeVideoJob = videoJob && (videoJob.state === "queued" || videoJob.state === "running") ? videoJob : null;
  const failedVideoJob = videoJob && (videoJob.state === "failed" || videoJob.state === "cancelled") ? videoJob : null;

  const asset = useMemo(
    () =>
      (mediaQ.data ?? []).find((a) => a.kind === "video" && (a.meta as { lesson_id?: string }).lesson_id === lessonId) ?? null,
    [mediaQ.data, lessonId],
  );

  useEffect(() => {
    for (const job of jobsQ.data ?? []) {
      if (job.state === "succeeded" && !seenDone.current.has(job.id)) {
        seenDone.current.add(job.id);
        void qc.invalidateQueries({ queryKey: ["media", canvasId] });
        void qc.invalidateQueries({ queryKey: ["lesson", canvasId, lessonId] });
        void qc.invalidateQueries({ queryKey: ["course", canvasId] });
      }
    }
  }, [jobsQ.data, qc, canvasId, lessonId]);

  const write = useMutation({
    mutationFn: () => api.generateLesson(lessonId, canvasId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["jobs", canvasId] });
      void qc.invalidateQueries({ queryKey: ["course", canvasId] });
    },
    onError: (e: Error) => setError(e.message),
  });
  const complete = useMutation({
    mutationFn: () => api.completeLesson(lessonId, canvasId),
    onSuccess: () => {
      setError("");
      void qc.invalidateQueries({ queryKey: ["lesson", canvasId, lessonId] });
      void qc.invalidateQueries({ queryKey: ["course", canvasId] });
      void qc.invalidateQueries({ queryKey: ["courses", canvasId] });
    },
    onError: (e: Error) => setError(e.message),
  });
  const makeVideo = useMutation({
    mutationFn: () => api.createVideo(canvasId, { lesson_id: lessonId }),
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
  const retry = useMutation({
    mutationFn: (id: string) => api.retryJob(id, canvasId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["jobs", canvasId] }),
  });

  if (lessonQ.isLoading) return <p className="status-text text-xs">Loading lesson…</p>;
  if (lessonQ.isError) {
    return (
      <div>
        <p role="alert" className="text-xs text-danger-400">
          {(lessonQ.error as Error).message}
        </p>
        <button className="btn-ghost !text-xs mt-2" onClick={onBack}>
          Back to the course
        </button>
      </div>
    );
  }
  if (!lesson) return null;

  const done = Boolean(lesson.progress?.completed_at);
  const citations = lesson.content?.citations ?? [];
  const citationByBlock = new Map(citations.map((c) => [c.block_index, c.citation]));
  const teachingBlocks = lesson.content ? lesson.content.blocks.filter((b) => b.type !== "check").length : 0;

  return (
    <div>
      <div className="flex items-start justify-between gap-2">
        <button className="text-body-sm text-ink-300 hover:text-ink-100" onClick={onBack}>
          ← Course
        </button>
        <span className="text-micro uppercase tracking-[0.12em] text-ink-400">{lesson.est_minutes} min</span>
      </div>

      <h1 className="mt-3 text-2xl font-semibold leading-tight tracking-tight text-ink-100">{lesson.title}</h1>
      <p className="mt-1.5 text-sm leading-6 text-ink-300">{lesson.objective}</p>
      <RationalePanel canvasId={canvasId} lessonId={lessonId} onOpenLesson={onOpenLesson} />
      {lesson.status === "ready" && teachingBlocks > 0 && (
        <p className="mt-2 text-xs text-ink-400">
          {citations.length > 0
            ? `${new Set(citations.map((c) => c.block_index)).size} of ${teachingBlocks} blocks traced to a source`
            : "No block in this lesson could be traced to a source yet"}
        </p>
      )}

      {lesson.status !== "ready" && (
        <div className="mt-4 border border-ink-700 rounded-lg p-3 bg-ink-850/60">
          <p className="text-xs text-ink-300">
            {lesson.status === "failed"
              ? "This lesson failed to write. Its content was not saved - try again."
              : lesson.status === "generating"
                ? "Writing this lesson…"
                : "This lesson has not been written yet."}
          </p>
          {lesson.status !== "generating" && (
            <button className="btn-primary !text-xs mt-2" onClick={() => write.mutate()} disabled={write.isPending}>
              {write.isPending ? "Starting…" : lesson.status === "failed" ? "Try again" : "Write this lesson"}
            </button>
          )}
        </div>
      )}

      {lesson.status === "ready" && lesson.content && (
        <article className="mt-3" aria-label={`Lesson: ${lesson.title}`}>
          {lesson.content.blocks.map((b, i) => {
            if (i === 0 && b.type === "heading" && b.text.trim().toLowerCase() === lesson.title.trim().toLowerCase()) return null;
            if (b.type === "check") {
              const ord = lesson.content!.blocks.slice(0, i).filter((x) => x.type === "check").length;
              const review = [...citations].filter((c) => c.block_index < i).pop()?.citation ?? citations[0]?.citation;
              return (
                <div key={i} className="mt-4">
                  <CheckpointCard
                    canvasId={canvasId}
                    sourceKind="lesson"
                    sourceId={lesson.id}
                    ord={ord}
                    check={b}
                    attempt={attemptsByOrd[ord] ?? null}
                    onReview={review ? () => setViewer(review) : undefined}
                    onOpenLesson={onOpenLesson}
                    onGraded={(attempt) => {
                      setGradedChecks((prev) => ({ ...prev, [ord]: attempt }));
                      void qc.invalidateQueries({ queryKey: ["checkpoints", canvasId, "lesson", lessonId] });
                      void qc.invalidateQueries({ queryKey: ["review"] });
                    }}
                  />
                </div>
              );
            }
            const citation = citationByBlock.get(i);
            return (
              <div key={i}>
                <Block block={b} />
                {citation && <CitationNote citation={citation} onOpen={() => setViewer(citation)} />}
              </div>
            );
          })}
        </article>
      )}

      {error && (
        <p role="alert" className="text-micro text-danger-400 mt-3">
          {error}
        </p>
      )}

      {viewer && <SourceViewer canvasId={canvasId} citation={viewer} onClose={() => setViewer(null)} />}

      {lesson.status === "ready" && (
        <div className="flex flex-wrap items-center gap-2 mt-4">
          <button
            className="btn-primary !text-xs"
            onClick={() => complete.mutate()}
            disabled={complete.isPending || done}
            title={done ? "Already completed" : "Mark this lesson finished"}
          >
            {done ? "Completed" : complete.isPending ? "Saving…" : "Mark complete"}
          </button>
          {hasNext && (
            <button className="btn-ghost !text-xs" onClick={onNext}>
              Next lesson →
            </button>
          )}
        </div>
      )}

      {lesson.status === "ready" && (
        <section className="mt-5 border-t border-ink-700 pt-4">
          <p className="text-micro uppercase tracking-wider text-ink-400 mb-2">Video</p>
          {asset ? (
            <VideoPlayer asset={asset} canvasId={canvasId} onAsk={onAsk} />
          ) : activeVideoJob ? (
            <div className="border border-ink-700 rounded-lg p-3 bg-ink-850/60" aria-live="polite">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-ink-200">{activeVideoJob.stage || "Rendering"}</p>
                <span className="text-micro tabular-nums text-ink-400">{activeVideoJob.progress}%</span>
              </div>
              <div className="mt-2 h-1.5 rounded-full bg-ink-700 overflow-hidden" role="progressbar" aria-valuenow={activeVideoJob.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Video progress">
                <div className="h-full bg-spark-500 transition-[width] duration-300" style={{ width: `${activeVideoJob.progress}%` }} />
              </div>
              <button className="text-micro text-ink-400 hover:text-danger-400 mt-2" onClick={() => cancel.mutate(activeVideoJob.id)}>
                Cancel
              </button>
            </div>
          ) : (
            <div>
              <button className="inline-flex items-center gap-1.5 btn-ghost !text-xs" onClick={() => makeVideo.mutate()} disabled={makeVideo.isPending}>
                <PlayIcon className="w-3.5 h-3.5" /> {makeVideo.isPending ? "Starting…" : "Make a video from this lesson"}
              </button>
              {failedVideoJob && (
                <div className="mt-2">
                  <p className="text-micro text-ink-400">{failedVideoJob.error ?? "The render stopped."}</p>
                  <button className="inline-flex items-center gap-1 text-micro text-spark-400 hover:text-spark-300 mt-1" onClick={() => retry.mutate(failedVideoJob.id)}>
                    <RefreshIcon className="w-3 h-3" /> Retry
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
