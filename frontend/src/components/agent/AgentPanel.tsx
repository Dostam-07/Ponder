import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AgentAction, AgentLogEntry, AgentPlan } from "@canvas-learn/shared";
import { api } from "../../lib/api";
import { useCanvasStore } from "../../stores/canvasStore";
import { CloseIcon, UndoIcon } from "../ui/Icons";

interface Props {
  open: boolean;
  onClose: () => void;
}

const EXAMPLES = ["Make a review card from the last answer", "Save my photosynthesis answer to the library"];

function actionSummary(entry: AgentLogEntry): string {
  const done = entry.results.filter((r) => r.status === "done").length;
  return `${done} of ${entry.results.length} action${entry.results.length === 1 ? "" : "s"} completed`;
}

/**
 * Workspace agent (P1.7). The planner proposes typed actions using real answer
 * ids; nothing runs until the learner ticks the confirmation box and presses the
 * run button. Every run is logged, and undo deletes only the rows it created.
 */
export function AgentPanel({ open, onClose }: Props) {
  const canvasId = useCanvasStore((s) => s.canvasId);
  const qc = useQueryClient();
  const [request, setRequest] = useState("");
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<AgentLogEntry | null>(null);

  const log = useQuery({
    queryKey: ["agent-log", canvasId],
    queryFn: () => api.agentLog(canvasId!),
    enabled: open && !!canvasId,
  });

  const reset = () => {
    setPlan(null);
    setSelected({});
    setConfirmed(false);
    setError("");
    setResults(null);
  };

  const propose = async () => {
    if (!canvasId || !request.trim()) return;
    setBusy(true);
    setError("");
    setResults(null);
    try {
      const p = await api.planAgent(canvasId, request.trim());
      setPlan(p);
      setSelected(Object.fromEntries(p.actions.map((a) => [a.id, true])));
      setConfirmed(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not plan that");
    } finally {
      setBusy(false);
    }
  };

  const chosen: AgentAction[] = (plan?.actions ?? []).filter((a) => selected[a.id]);

  const run = async () => {
    if (!canvasId || !plan || !confirmed || chosen.length === 0) return;
    setBusy(true);
    setError("");
    try {
      const { entry } = await api.executeAgent(canvasId, plan.request, chosen);
      setResults(entry);
      setPlan(null);
      setSelected({});
      setConfirmed(false);
      await qc.invalidateQueries({ queryKey: ["agent-log", canvasId] });
      await qc.invalidateQueries({ queryKey: ["cards", canvasId] });
      await qc.invalidateQueries({ queryKey: ["library", canvasId] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not run those actions");
    } finally {
      setBusy(false);
    }
  };

  const undo = async (entryId: string) => {
    if (!canvasId) return;
    setBusy(true);
    setError("");
    try {
      const { entry } = await api.undoAgent(canvasId, entryId);
      setResults((prev) => (prev?.id === entry.id ? entry : prev));
      await qc.invalidateQueries({ queryKey: ["agent-log", canvasId] });
      await qc.invalidateQueries({ queryKey: ["cards", canvasId] });
      await qc.invalidateQueries({ queryKey: ["library", canvasId] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not undo that run");
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Workspace agent">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside className="popover-surface absolute right-0 top-0 flex h-full w-full max-w-xl animate-slide-in flex-col overflow-y-auto p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-body-sm font-semibold text-ink-100">Workspace agent</h2>
            <p className="mt-0.5 text-caption text-ink-400">It proposes small actions from this workspace's answers. Nothing runs until you confirm.</p>
          </div>
          <button className="btn-ghost" onClick={onClose} aria-label="Close agent" title="Close">
            <CloseIcon />
          </button>
        </div>

        {!canvasId ? (
          <p className="mt-4 text-caption text-ink-400">Open a workspace first.</p>
        ) : (
          <>
            <label className="mt-3 block">
              <span className="mb-1 block text-micro uppercase tracking-[0.08em] text-ink-400">What should the agent do?</span>
              <textarea
                className="input-bar w-full text-body"
                rows={3}
                value={request}
                onChange={(e) => setRequest(e.target.value)}
                placeholder="Make a review card from the photosynthesis answer"
                disabled={busy}
              />
            </label>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {EXAMPLES.map((ex) => (
                <button
                  key={ex}
                  className="rounded-full border border-ink-600 px-2 py-0.5 text-micro text-ink-400 transition-colors hover:border-spark-500 hover:text-spark-300"
                  onClick={() => setRequest(ex)}
                  disabled={busy}
                >
                  {ex}
                </button>
              ))}
            </div>
            <button className="btn-primary mt-3" onClick={() => void propose()} disabled={busy || !request.trim()}>
              {busy && !plan ? "Proposing actions..." : "Propose actions"}
            </button>

            {error && <p role="alert" className="mt-2 text-caption text-danger-400">{error}</p>}

            {plan && (
              <div className="mt-4 rounded-xl border border-ink-700 p-3" aria-live="polite">
                <p className="text-micro uppercase tracking-[0.08em] text-ink-400">Proposed plan</p>
                {plan.actions.length === 0 ? (
                  <p className="mt-1 text-caption text-ink-300">{plan.note || "No matching action in this workspace."}</p>
                ) : (
                  <>
                    <ul className="mt-2 space-y-2">
                      {plan.actions.map((a) => (
                        <li key={a.id} className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-1 h-4 w-4 accent-spark-500"
                            checked={!!selected[a.id]}
                            onChange={(e) => setSelected((prev) => ({ ...prev, [a.id]: e.target.checked }))}
                            aria-label={a.title}
                          />
                          <span className="min-w-0">
                            <span className="block text-caption text-ink-200">{a.title}</span>
                            <span className="block text-micro text-ink-400">
                              {a.reason || "Chosen from your request"} · answer: {a.node_title}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                    <label className="mt-3 flex items-start gap-2 border-t border-ink-700 pt-2.5">
                      <input
                        type="checkbox"
                        className="mt-0.5 h-4 w-4 accent-spark-500"
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      <span className="text-caption text-ink-300">
                        I reviewed these {chosen.length} action{chosen.length === 1 ? "" : "s"} and want to create the rows. I can undo this run.
                      </span>
                    </label>
                    <button className="btn-primary mt-3 w-full" disabled={busy || !confirmed || chosen.length === 0} onClick={() => void run()}>
                      {busy ? "Running..." : `Confirm and run ${chosen.length} action${chosen.length === 1 ? "" : "s"}`}
                    </button>
                  </>
                )}
              </div>
            )}

            {results && (
              <div className="mt-4 rounded-xl border border-ink-700 p-3" aria-live="polite">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-micro uppercase tracking-[0.08em] text-ink-400">{results.undone_at ? "Run undone" : "Run complete"}</p>
                    <p className="mt-0.5 text-caption text-ink-300">{actionSummary(results)}</p>
                  </div>
                  {!results.undone_at && (
                    <button
                      className="btn-ghost border border-ink-600 rounded-lg px-2.5 py-1.5 text-micro"
                      onClick={() => void undo(results.id)}
                      disabled={busy}
                    >
                      <UndoIcon className="h-3.5 w-3.5" /> Undo this run
                    </button>
                  )}
                </div>
                <ul className="mt-2 space-y-1">
                  {results.results.map((r) => (
                    <li key={r.action_id} className="text-caption text-ink-300">
                      <span className={r.status === "done" ? "text-success-400" : r.status === "undone" ? "text-ink-500" : "text-danger-400"}>
                        {r.status === "done" ? "Done" : r.status === "undone" ? "Undone" : "Failed"}:
                      </span>{" "}
                      {r.summary}
                    </li>
                  ))}
                </ul>
                <button
                  className="mt-2 text-caption text-spark-400 hover:text-spark-300"
                  onClick={() => {
                    reset();
                    setRequest("");
                  }}
                >
                  Plan another action
                </button>
              </div>
            )}

            {(log.data?.entries.length ?? 0) > 0 && (
              <div className="mt-5 border-t border-ink-700 pt-3">
                <p className="text-micro uppercase tracking-[0.08em] text-ink-400">Recent runs</p>
                <ul className="mt-2 space-y-2">
                  {log.data!.entries.slice(0, 5).map((entry) => (
                    <li key={entry.id} className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-caption text-ink-300">{entry.request || "Agent run"}</p>
                        <p className="text-micro text-ink-500">
                          {new Date(entry.created_at).toLocaleString()} · {entry.undone_at ? "Undone" : actionSummary(entry)}
                        </p>
                      </div>
                      {!entry.undone_at && (
                        <button
                          className="shrink-0 text-micro text-ink-400 hover:text-spark-300"
                          onClick={() => void undo(entry.id)}
                          disabled={busy}
                        >
                          Undo
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
