import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CanvasSources } from "@canvas-learn/shared";
import { api } from "../../lib/api";
import { MaterialDialog } from "../learning/MaterialDialog";
import { CloseIcon, PlusIcon } from "../ui/Icons";

/** Concept-chip actions (roadmap 3) - implemented in CanvasPage against real canvas nodes. */
export interface ConceptActions {
  explain: (concept: string, materialId: string, materialTitle: string) => void;
  visualize: (concept: string, materialId: string, materialTitle: string) => void;
  practice: (concept: string, materialId: string, materialTitle: string) => void;
}

interface Props {
  open: boolean;
  onClose: () => void;
  canvasId: string;
  canvasTitle: string;
  /** Jump the canvas to this node (auto-focus handles the framing). */
  onOpenNode: (nodeId: string) => void;
  concepts?: ConceptActions;
}

type MaterialMeta = CanvasSources["materials"][number];

function ProvenanceBadge({ status }: { status: "sourced" | "context" | "uncertain" }) {
  return (
    <span
      className={`inline-flex items-center text-micro rounded-full px-1.5 py-0.5 border whitespace-nowrap ${
        status === "sourced"
          ? "border-success-500/40 bg-success-500/10 text-success-300"
          : status === "context"
            ? "border-info-500/40 bg-info-500/10 text-info-300"
            : "border-warning-500/40 bg-warning-500/10 text-warning-300"
      }`}
    >
      {status === "sourced" ? "From your source" : status === "context" ? "Added context" : "Uncertain"}
    </span>
  );
}

const KIND_LABEL: Record<string, string> = {
  pdf: "PDF",
  url: "Web",
  text: "Text",
  image: "Image",
  docx: "Word",
  pptx: "Slides",
  epub: "Book",
  youtube: "Video",
  audio: "Recording",
};

/** Search this workspace's indexed passages; says whether it was semantic or keyword. */
function SourceSearch({ canvasId }: { canvasId: string }) {
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const search = useQuery({
    queryKey: ["retrieval", canvasId, query],
    queryFn: () => api.retrieve(canvasId, query, { k: 5 }),
    enabled: query.trim().length > 2,
  });

  return (
    <section>
      <h4 className="mb-2 text-micro font-semibold uppercase tracking-[0.12em] text-ink-400">Search inside sources</h4>
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(input.trim());
        }}
      >
        <input
          className="flex-1 rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-body-sm text-ink-100 focus:border-spark-500 focus:outline-none"
          value={input}
          maxLength={300}
          onChange={(e) => setInput(e.target.value)}
          placeholder="e.g. how chlorophyll absorbs light"
          aria-label="Search inside this workspace's sources"
        />
        <button className="btn-ghost !text-xs !px-2.5" type="submit" disabled={input.trim().length < 3 || search.isFetching}>
          Search
        </button>
      </form>

      {search.isError && (
        <p role="alert" className="text-micro text-danger-400 mt-2">
          {(search.error as Error).message}
        </p>
      )}
      {search.data && (
        <div className="mt-2">
          <p className="text-micro text-ink-500 mb-1.5">
            {search.data.chunks.length === 0 ? "No passage matched." : `${search.data.chunks.length} passage${search.data.chunks.length === 1 ? "" : "s"}`}
            {search.data.mode === "vector" ? " · semantic" : " · keyword"}
            {search.data.note ? ` · ${search.data.note}` : ""}
          </p>
          <ul className="space-y-1.5">
            {search.data.chunks.map((c) => (
              <li key={c.chunk_id} className="border border-ink-700 rounded-lg px-2.5 py-2 bg-ink-850/60">
                <p className="text-micro text-ink-500 truncate">
                  {c.material_title} · passage {c.ord + 1}
                </p>
                <p className="text-micro text-ink-300 leading-snug mt-0.5 line-clamp-3">{c.text}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function MaterialCard({ m, canvasId, concepts }: { m: MaterialMeta; canvasId: string; concepts?: ConceptActions }) {
  const qc = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [activeConcept, setActiveConcept] = useState<string | null>(null);
  const excerpt = useQuery({
    queryKey: ["material", m.id, canvasId],
    queryFn: () => api.material(m.id, canvasId),
    enabled: expanded,
  });

  const summarize = useMutation({
    mutationFn: () => api.materialSummary(m.id, canvasId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["canvas-sources", canvasId] }),
  });

  return (
    <div className="border border-ink-700 rounded-lg p-3 bg-ink-850/60">
      <div className="flex items-start gap-2">
        <span className="text-micro font-medium uppercase tracking-wider border border-ink-600 rounded px-1.5 py-0.5 text-ink-300 mt-0.5">
          {KIND_LABEL[m.kind] ?? m.kind}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-body-sm font-medium text-ink-100" title={m.title}>
            {m.title}
          </p>
          <p className="text-micro text-ink-400 mt-0.5">
            {m.char_count < 1000 ? `${m.char_count} chars` : `${(m.char_count / 1000).toFixed(1)}K chars`}
            {m.chunk_count > 0
              ? ` · ${m.chunk_count} passage${m.chunk_count === 1 ? "" : "s"} indexed`
              : m.indexed_at
                ? " · no passages"
                : " · indexing…"}
            {m.cited_by > 0 && ` · grounds ${m.cited_by} answer${m.cited_by === 1 ? "" : "s"}`}
          </p>
        </div>
      </div>

      {m.summary ? (
        <>
          <p className="text-micro text-ink-300 leading-snug mt-2">{m.summary}</p>
          {m.key_points.length > 0 && (
            <ul className="mt-2 space-y-0.5">
              {m.key_points.slice(0, 6).map((k, i) => (
                <li key={i} className="text-micro text-ink-300 leading-snug">
                  <span className="text-spark-400">·</span> {k}
                </li>
              ))}
            </ul>
          )}
          {m.concepts.length > 0 && (
            <div className="mt-2">
              <p className="text-micro uppercase tracking-wider text-ink-400 mb-1">
                Core concepts {concepts ? "- click one to dive in" : ""}
              </p>
              <div className="flex flex-wrap gap-1">
                {m.concepts.map((c) => {
                  const active = activeConcept === c;
                  return (
                    <button
                      key={c}
                      className={`text-micro rounded-full px-2 py-0.5 border transition-colors ${
                        active
                          ? "border-spark-500 bg-spark-500/10 text-spark-300"
                          : "border-ink-600 text-ink-300 hover:border-spark-500/60 hover:text-ink-100"
                      }`}
                      onClick={() => setActiveConcept(active ? null : c)}
                      title={concepts ? `Dive into “${c}”` : c}
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
              {activeConcept && concepts && (
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  <button
                    className="text-micro text-ink-300 border border-ink-600 hover:border-spark-500 hover:text-ink-100 rounded-full px-2 py-0.5 transition-colors"
                    title="Explain this concept in the context of this source"
                    onClick={() => {
                      concepts.explain(activeConcept, m.id, m.title);
                      setActiveConcept(null);
                    }}
                  >
                    Explain
                  </button>
                  <button
                    className="text-micro text-ink-300 border border-ink-600 hover:border-spark-500 hover:text-ink-100 rounded-full px-2 py-0.5 transition-colors"
                    title="Generate a visual (diagram/chart) for this concept"
                    onClick={() => {
                      concepts.visualize(activeConcept, m.id, m.title);
                      setActiveConcept(null);
                    }}
                  >
                    Visualize
                  </button>
                  <button
                    className="text-micro text-ink-300 border border-ink-600 hover:border-spark-500 hover:text-ink-100 rounded-full px-2 py-0.5 transition-colors"
                    title="Practice this concept (opens once a node exists)"
                    onClick={() => {
                      concepts.practice(activeConcept, m.id, m.title);
                      setActiveConcept(null);
                    }}
                  >
                    Practice
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <button
          className="text-micro text-spark-400 hover:text-spark-300 mt-2"
          disabled={summarize.isPending}
          onClick={() => summarize.mutate()}
          title="Generate a summary, key points, and core concepts from this source"
        >
          {summarize.isPending ? "Summarizing…" : "Summarize this source →"}
        </button>
      )}

      <button className="text-micro text-ink-400 hover:text-ink-200 mt-2" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
        {expanded ? "Hide excerpt" : "Read excerpt"}
      </button>
      {expanded && (
        <p className="text-micro text-ink-300 leading-relaxed mt-1.5 whitespace-pre-wrap max-h-48 overflow-y-auto border-t border-ink-700 pt-1.5">
          {excerpt.isPending ? "Loading…" : (excerpt.data?.content ?? "").slice(0, 2000) || "(no readable text)"}
        </p>
      )}
    </div>
  );
}

export function SourcesPanel({ open, onClose, canvasId, canvasTitle, onOpenNode, concepts }: Props) {
  const [addOpen, setAddOpen] = useState(false);
  const qc = useQueryClient();
  const seenDone = useRef<Set<string>>(new Set());
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["canvas-sources", canvasId],
    queryFn: () => api.canvasSources(canvasId),
    enabled: open,
  });
  const jobsQ = useQuery({
    queryKey: ["jobs", canvasId],
    queryFn: () => api.jobs(canvasId),
    enabled: open,
    refetchInterval: open ? 2000 : false,
  });
  const cancelJob = useMutation({
    mutationFn: (id: string) => api.cancelJob(id, canvasId),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["jobs", canvasId] }),
  });

  // A finished transcript is a new source: refresh the list exactly once per job.
  useEffect(() => {
    let refresh = false;
    for (const job of jobsQ.data ?? []) {
      if (job.state === "succeeded" && (job.kind === "transcribe_media" || job.kind === "ingest_material") && !seenDone.current.has(job.id)) {
        seenDone.current.add(job.id);
        refresh = true;
      }
    }
    if (refresh) {
      void qc.invalidateQueries({ queryKey: ["canvas-sources", canvasId] });
      void qc.invalidateQueries({ queryKey: ["materials", canvasId] });
    }
  }, [jobsQ.data, qc, canvasId]);

  if (!open) return null;
  const recordingJobs = (jobsQ.data ?? []).filter((j) => j.kind === "transcribe_media");

  return (
    <>
      <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Source Explorer">
        <div className="absolute inset-0 bg-black/40 lg:bg-transparent" onClick={onClose} aria-hidden="true" />
        <aside className="absolute inset-y-0 right-0 w-full max-w-md bg-ink-900 border-l border-ink-700 shadow-2xl flex flex-col">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-ink-700">
            <span className="text-sm font-medium text-ink-100">Source Explorer</span>
            {data && (
              <span className="text-micro text-ink-400">
                {data.materials.length} source{data.materials.length === 1 ? "" : "s"} · {data.answers.length} audited answer{data.answers.length === 1 ? "" : "s"}
              </span>
            )}
            <div className="flex-1" />
            <button className="btn-ghost !p-1.5" onClick={() => setAddOpen(true)} title="Add a source to this canvas" aria-label="Add source">
              <PlusIcon className="w-4 h-4" />
            </button>
            <button className="btn-ghost !p-1.5" onClick={onClose} title="Close" aria-label="Close">
              <CloseIcon />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {isLoading && <p className="text-xs text-ink-400">Loading sources…</p>}
            {error && <p className="text-xs text-danger-400">Could not load sources: {(error as Error).message}</p>}
            {data && (
              <>
                {recordingJobs.length > 0 && (
                  <section aria-live="polite">
                    <h4 className="mb-2 text-micro font-semibold uppercase tracking-[0.12em] text-ink-400">Recordings</h4>
                    <ul className="space-y-2">
                      {recordingJobs.slice(0, 4).map((job) => (
                        <li key={job.id} className="border border-ink-700 rounded-lg p-3 bg-ink-850/60">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs text-ink-200 truncate">{job.stage || "Transcribing"}</p>
                            {(job.state === "queued" || job.state === "running") && (
                              <span className="text-micro tabular-nums text-ink-400">{job.progress}%</span>
                            )}
                          </div>
                          {(job.state === "queued" || job.state === "running") && (
                            <>
                              <div className="mt-2 h-1.5 rounded-full bg-ink-700 overflow-hidden" role="progressbar" aria-valuenow={job.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Transcription progress">
                                <div className="h-full bg-spark-500 transition-[width] duration-300" style={{ width: `${job.progress}%` }} />
                              </div>
                              <button className="text-micro text-ink-400 hover:text-danger-400 mt-2" onClick={() => cancelJob.mutate(job.id)}>
                                Cancel
                              </button>
                            </>
                          )}
                          {(job.state === "failed" || job.state === "cancelled") && (
                            <p className="text-micro text-danger-400 mt-1 leading-snug">{job.error ?? "Transcription stopped."}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                <SourceSearch canvasId={canvasId} />

                <section>
                  <h4 className="mb-2 text-micro font-semibold uppercase tracking-[0.12em] text-ink-400">Your sources</h4>
                  {data.materials.length === 0 ? (
                    <p className="text-xs text-ink-400 leading-relaxed">
                      No sources attached yet. Add notes, a PDF, or a web page - answers grounded in them get provenance labels you can audit below.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {data.materials.map((m) => (
                        <MaterialCard key={m.id} m={m} canvasId={canvasId} concepts={concepts} />
                      ))}
                    </div>
                  )}
                </section>

                <section>
                  <h4 className="mb-2 text-micro font-semibold uppercase tracking-[0.12em] text-ink-400">Answer provenance</h4>
                  {data.answers.length === 0 ? (
                    <p className="text-xs text-ink-400 leading-relaxed">
                      Nothing to audit yet. Ask questions against a source (or with web search on) and each answer's evidential status lands here.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {data.answers.map((a) => (
                        <button
                          key={a.node_id}
                          className="w-full text-left border border-ink-700 hover:border-spark-500/60 rounded-lg px-3 py-2 transition-colors"
                          onClick={() => {
                            onOpenNode(a.node_id);
                            onClose();
                          }}
                          title="Jump to this answer on the canvas"
                        >
                          <div className="flex items-center gap-2">
                            {a.provenance ? (
                              <ProvenanceBadge status={a.provenance.status} />
                            ) : (
                              <span className="text-micro text-ink-400 border border-ink-600 rounded-full px-1.5 py-0.5">Grounded</span>
                            )}
                            <span className="text-xs text-ink-200 truncate flex-1">{a.title}</span>
                          </div>
                          {a.provenance?.status === "sourced" && a.provenance.quote && (
                            <p className="text-micro text-ink-400 italic leading-snug mt-1">“{a.provenance.quote}”</p>
                          )}
                          {a.sources.length > 0 && (
                            <p className="text-micro text-ink-400 leading-snug mt-1">
                              Web: {a.sources.map((s) => s.title).join("; ").slice(0, 120)}
                            </p>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <button className="text-micro text-ink-400 hover:text-ink-200" onClick={() => refetch()}>
                  Refresh
                </button>
              </>
            )}
          </div>
        </aside>
      </div>
      <MaterialDialog open={addOpen} onClose={() => setAddOpen(false)} canvasId={canvasId} canvasTitle={canvasTitle} onAdded={() => refetch()} />
    </>
  );
}
