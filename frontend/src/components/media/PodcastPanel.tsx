import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Course, NodeEntity } from "@canvas-learn/shared";
import { api, type JobView, type MediaAssetView } from "../../lib/api";
import { useCanvasStore } from "../../stores/canvasStore";
import { CloseIcon, PlayIcon, RefreshIcon, TrashIcon } from "../ui/Icons";
import { PodcastPlayer, type PodcastAskPayload } from "./PodcastPlayer";

interface Props {
  open: boolean;
  onClose: () => void;
  canvasId: string;
  onAsk: (payload: PodcastAskPayload) => void;
}

const STATE_LABEL: Record<JobView["state"], string> = {
  queued: "Waiting",
  running: "Rendering",
  succeeded: "Ready",
  failed: "Failed",
  cancelled: "Cancelled",
};

function mmss(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Podcast studio for one workspace: two voices discuss one answer or lesson. */
export function PodcastPanel({ open, onClose, canvasId, onAsk }: Props) {
  const qc = useQueryClient();
  const nodes = useCanvasStore((s) => s.nodes);
  const [sourceKey, setSourceKey] = useState("");
  const [focus, setFocus] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const seenDone = useRef<Set<string>>(new Set());

  const media = useQuery({ queryKey: ["media", canvasId], queryFn: () => api.media(canvasId), enabled: open });
  const jobs = useQuery({
    queryKey: ["jobs", canvasId],
    queryFn: () => api.jobs(canvasId),
    enabled: open,
    refetchInterval: open ? 1500 : false,
  });
  const courses = useQuery({ queryKey: ["courses", canvasId], queryFn: () => api.courses(canvasId), enabled: open });
  const courseIds = (courses.data?.courses ?? []).map((c) => c.id);
  const courseDetails = useQuery({
    queryKey: ["course-details-for-podcast", canvasId, courseIds.join(",")],
    enabled: open && courseIds.length > 0,
    queryFn: async () => {
      const results = await Promise.all(courseIds.map((id) => api.course(id, canvasId)));
      return results.map((r) => r.course);
    },
  });

  const completed = useMemo(
    () =>
      Object.values(nodes)
        .filter((n): n is NodeEntity => !!n && n.status === "complete" && n.answer_text.trim().length > 0)
        .sort((a, b) => b.created_at - a.created_at),
    [nodes],
  );
  const readyLessons = useMemo(
    () => (courseDetails.data ?? []).flatMap((c: Course) => c.modules.flatMap((m) => m.lessons.filter((l) => l.status === "ready").map((l) => ({ ...l, courseTitle: c.title })))),
    [courseDetails.data],
  );

  useEffect(() => {
    if (!open) return;
    setError("");
    setSelectedId(null);
  }, [open]);

  useEffect(() => {
    if (!sourceKey && completed.length > 0) setSourceKey(`node:${completed[0]!.id}`);
  }, [completed, sourceKey]);

  useEffect(() => {
    for (const job of jobs.data ?? []) {
      if (job.state === "succeeded" && !seenDone.current.has(job.id)) {
        seenDone.current.add(job.id);
        void qc.invalidateQueries({ queryKey: ["media", canvasId] });
      }
    }
  }, [jobs.data, qc, canvasId]);

  const create = useMutation({
    mutationFn: () => {
      const [kind, id] = sourceKey.split(":");
      if (!id) throw new Error("Pick an answer or a lesson first");
      return api.createPodcast(canvasId, kind === "lesson" ? { lesson_id: id, focus } : { node_id: id, focus });
    },
    onSuccess: () => {
      setFocus("");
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
    onError: (e: Error) => setError(e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteMedia(id, canvasId),
    onSuccess: () => {
      setSelectedId(null);
      void qc.invalidateQueries({ queryKey: ["media", canvasId] });
    },
  });

  if (!open) return null;

  const assets = (media.data ?? []).filter((a) => a.kind === "podcast");
  const selected = assets.find((a) => a.id === selectedId) ?? null;
  const activeJobs = (jobs.data ?? []).filter((j) => j.kind === "podcast_generate" && (j.state === "queued" || j.state === "running"));
  const failedJobs = (jobs.data ?? []).filter((j) => j.kind === "podcast_generate" && (j.state === "failed" || j.state === "cancelled")).slice(0, 3);

  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Podcast studio">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside className="absolute right-0 top-0 h-full w-full max-w-lg popover-surface p-5 overflow-y-auto animate-slide-in">
        <div className="flex items-start justify-between gap-3 mb-1">
          <h2 className="text-sm font-medium text-ink-100">{selected ? "Episode" : "Podcast studio"}</h2>
          <button className="btn-ghost !p-1.5" onClick={onClose} title="Close" aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        {selected ? (
          <div className="mt-3">
            <button className="text-micro text-ink-400 hover:text-ink-200 mb-2" onClick={() => setSelectedId(null)}>
              ← All episodes
            </button>
            <PodcastPlayer asset={selected} canvasId={canvasId} onAsk={onAsk} />
          </div>
        ) : (
          <>
            <p className="text-xs text-ink-400 mb-4">
              Two hosts talk through one answer or lesson from this workspace. Every chapter keeps the passage it came from, so you
              can ask about any line without leaving the workspace.
            </p>

            <section className="border border-ink-700 rounded-lg p-3 bg-ink-850/60">
              <p className="text-micro uppercase tracking-wider text-ink-400 mb-2">New episode</p>
              {completed.length === 0 && readyLessons.length === 0 ? (
                <p className="text-xs text-ink-400">Finish an answer or write a lesson first - an episode is built from what this workspace already knows.</p>
              ) : (
                <div className="space-y-2">
                  <label className="block">
                    <span className="field-label">Source</span>
                    <select
                      className="w-full mt-1 bg-ink-900 border border-ink-700 rounded-lg text-xs text-ink-100 px-2.5 py-2"
                      value={sourceKey}
                      onChange={(e) => setSourceKey(e.target.value)}
                      aria-label="Source for the episode"
                    >
                      {completed.length > 0 && (
                        <optgroup label="Completed answers">
                          {completed.map((n) => (
                            <option key={n.id} value={`node:${n.id}`}>
                              {(n.title || n.question).slice(0, 80)}
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {readyLessons.length > 0 && (
                        <optgroup label="Ready lessons">
                          {readyLessons.map((l) => (
                            <option key={l.id} value={`lesson:${l.id}`}>
                              {l.courseTitle.slice(0, 30)} · {l.title.slice(0, 50)}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </label>
                  <label className="block">
                    <span className="field-label">Focus (optional)</span>
                    <input
                      className="w-full mt-1 bg-ink-900 border border-ink-700 rounded-lg text-xs text-ink-100 px-2.5 py-2"
                      value={focus}
                      maxLength={200}
                      onChange={(e) => setFocus(e.target.value)}
                      placeholder="e.g. keep the examples concrete"
                      aria-label="Optional focus for the episode"
                    />
                  </label>
                  <button
                    className="btn-primary !text-xs w-full"
                    disabled={create.isPending || !sourceKey || activeJobs.length > 0}
                    onClick={() => create.mutate()}
                    title={activeJobs.length > 0 ? "Wait for the current render to finish" : "Create an episode"}
                  >
                    {create.isPending ? "Starting…" : "Create episode"}
                  </button>
                  <p className="text-micro text-ink-500">About 3 minutes · local voices · nothing leaves this machine</p>
                </div>
              )}
              {error && (
                <p role="alert" className="text-micro text-danger-400 mt-2">
                  {error}
                </p>
              )}
            </section>

            {activeJobs.length > 0 && (
              <section className="mt-4" aria-live="polite">
                <p className="text-micro uppercase tracking-wider text-ink-400 mb-2">Rendering</p>
                <ul className="space-y-2">
                  {activeJobs.map((job) => (
                    <li key={job.id} className="border border-ink-700 rounded-lg p-3 bg-ink-850/60">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs text-ink-200">{job.stage || STATE_LABEL[job.state]}</p>
                        <span className="text-micro tabular-nums text-ink-400">{job.progress}%</span>
                      </div>
                      <div className="mt-2 h-1.5 rounded-full bg-ink-700 overflow-hidden" role="progressbar" aria-valuenow={job.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Episode progress">
                        <div className="h-full bg-spark-500 transition-[width] duration-300" style={{ width: `${job.progress}%` }} />
                      </div>
                      <button className="text-micro text-ink-400 hover:text-danger-400 mt-2" onClick={() => cancel.mutate(job.id)}>
                        Cancel
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {failedJobs.length > 0 && (
              <section className="mt-4">
                <p className="text-micro uppercase tracking-wider text-ink-400 mb-2">Needs attention</p>
                <ul className="space-y-2">
                  {failedJobs.map((job) => (
                    <li key={job.id} className="border border-ink-700 rounded-lg p-3 bg-ink-850/60">
                      <p className="text-xs text-ink-200">{STATE_LABEL[job.state]}</p>
                      <p className="text-micro text-ink-400 mt-0.5 line-clamp-2">{job.error ?? "The render stopped."}</p>
                      <button className="inline-flex items-center gap-1 text-micro text-spark-400 hover:text-spark-300 mt-2" onClick={() => retry.mutate(job.id)}>
                        <RefreshIcon className="w-3 h-3" /> Retry
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="mt-5">
              <p className="text-micro uppercase tracking-wider text-ink-400 mb-2">This workspace</p>
              {media.isLoading ? (
                <p className="status-text text-xs">Loading episodes…</p>
              ) : assets.length === 0 ? (
                <p className="text-xs text-ink-400">No episode yet. Create one above.</p>
              ) : (
                <ul className="space-y-2">
                  {assets.map((asset: MediaAssetView) => (
                    <li key={asset.id} className="border border-ink-700 rounded-lg p-3 bg-ink-850/60">
                      <div className="flex items-start gap-2">
                        <button
                          className="mt-0.5 w-9 h-9 rounded-full border border-spark-500/40 text-spark-400 flex items-center justify-center hover:bg-spark-500/10 shrink-0"
                          onClick={() => setSelectedId(asset.id)}
                          aria-label={`Play ${asset.title}`}
                          title="Play and ask about any line"
                        >
                          <PlayIcon className="w-4 h-4" />
                        </button>
                        <div className="min-w-0 flex-1">
                          <button className="text-left text-xs text-ink-100 hover:text-spark-300 w-full truncate" onClick={() => setSelectedId(asset.id)}>
                            {asset.title || "Untitled episode"}
                          </button>
                          <p className="text-micro text-ink-500 mt-0.5">
                            {mmss(asset.duration_ms ?? 0)} ·{" "}
                            {Array.isArray(asset.meta.chapters) ? asset.meta.chapters.length : 0} chapters ·{" "}
                            {(asset.bytes / 1_048_576).toFixed(1)} MB
                            {asset.meta.single_voice === true ? " · one voice" : ""}
                          </p>
                        </div>
                        <button
                          className="btn-ghost !p-1"
                          onClick={() => remove.mutate(asset.id)}
                          aria-label={`Delete ${asset.title}`}
                          title="Delete episode and its file"
                        >
                          <TrashIcon className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </aside>
    </div>
  );
}
