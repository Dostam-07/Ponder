import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BRIDGE_SCOPES, type BridgeScope } from "@canvas-learn/shared";
import { api } from "../../lib/api";
import { useCanvasStore } from "../../stores/canvasStore";
import { CloseIcon } from "../ui/Icons";

interface Props {
  open: boolean;
  onClose: () => void;
}

function when(ms: number | null): string {
  if (!ms) return "Never";
  return new Date(ms).toLocaleString();
}

/**
 * Local agent bridge (P2.5). Off unless enabled for this workspace. The token is
 * shown once, scopes are chosen explicitly, and disabling deletes the stored hash
 * so the old token fails on its next request.
 */
export function BridgePanel({ open, onClose }: Props) {
  const canvasId = useCanvasStore((s) => s.canvasId);
  const qc = useQueryClient();
  const [scopes, setScopes] = useState<BridgeScope[]>(["read", "course_create"]);
  const [token, setToken] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDisable, setConfirmDisable] = useState(false);

  const statusQ = useQuery({
    queryKey: ["bridge", canvasId],
    queryFn: () => api.bridgeStatus(canvasId!),
    enabled: open && !!canvasId,
  });
  const logQ = useQuery({
    queryKey: ["bridge-log", canvasId],
    queryFn: () => api.bridgeLog(canvasId!),
    enabled: open && !!canvasId && Boolean(statusQ.data?.enabled),
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["bridge", canvasId] });
    await qc.invalidateQueries({ queryKey: ["bridge-log", canvasId] });
  };

  const enable = async () => {
    setError("");
    setBusy(true);
    try {
      const result = await api.enableBridge(canvasId!, scopes);
      setToken(result.token);
      setCopied(false);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not enable the bridge");
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setError("");
    try {
      await api.disableBridge(canvasId!);
      setToken("");
      setConfirmDisable(false);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not disable the bridge");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      setError("Copying was blocked by the browser. Select the token and copy it manually.");
    }
  };

  const status = statusQ.data;

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Local agent bridge">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside className="popover-surface absolute right-0 top-0 flex h-full w-full max-w-xl animate-slide-in flex-col overflow-y-auto p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-body-sm font-semibold text-ink-100">Local agent bridge</h2>
            <p className="mt-0.5 text-caption text-ink-400">
              Let a local tool read this workspace or create a course, with a token you can revoke at any time.
            </p>
          </div>
          <button className="btn-ghost" onClick={onClose} aria-label="Close local agent bridge" title="Close">
            <CloseIcon />
          </button>
        </div>

        {!canvasId ? (
          <p className="mt-4 text-caption text-ink-400">Open a workspace first.</p>
        ) : statusQ.isLoading ? (
          <p className="status-text mt-4 text-caption">Checking the bridge…</p>
        ) : (
          <>
            <section className="mt-4 rounded-lg border border-ink-700 bg-ink-850/60 p-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-caption text-ink-200">{status?.enabled ? "Enabled for this workspace" : "Off"}</p>
                <span
                  className={`status-pill ${status?.enabled ? "status-pill-success" : "status-pill-neutral"} !text-micro`}
                  aria-live="polite"
                >
                  {status?.enabled ? "Token active" : "No token"}
                </span>
              </div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-micro text-ink-400">
                <dt>Token</dt>
                <dd className="text-ink-300">{status?.token_prefix ? `${status.token_prefix}…` : "None"}</dd>
                <dt>Created</dt>
                <dd className="text-ink-300">{when(status?.created_at ?? null)}</dd>
                <dt>Last used</dt>
                <dd className="text-ink-300">{when(status?.last_used_at ?? null)}</dd>
                <dt>Calls logged</dt>
                <dd className="text-ink-300">{status?.calls ?? 0}</dd>
              </dl>
            </section>

            <fieldset className="mt-4">
              <legend className="text-micro uppercase tracking-[0.08em] text-ink-400">What a token may do</legend>
              <div className="mt-2 space-y-2">
                {BRIDGE_SCOPES.map((s) => (
                  <label key={s.scope} className="flex items-start gap-2 rounded-md border border-ink-700 p-2.5">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={scopes.includes(s.scope)}
                      onChange={(e) =>
                        setScopes((prev) => (e.target.checked ? [...prev, s.scope] : prev.filter((x) => x !== s.scope)))
                      }
                    />
                    <span>
                      <span className="block text-caption text-ink-200">{s.label}</span>
                      <span className="block text-micro text-ink-500">{s.detail}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button className="btn-primary !text-xs" onClick={() => void enable()} disabled={busy || scopes.length === 0}>
                {status?.enabled ? "Rotate token" : "Enable bridge"}
              </button>
              {status?.enabled &&
                (confirmDisable ? (
                  <span className="flex items-center gap-2">
                    <button className="btn-ghost !text-xs !text-danger-300" onClick={() => void disable()} disabled={busy}>
                      Confirm disable
                    </button>
                    <button className="btn-ghost !text-xs" onClick={() => setConfirmDisable(false)}>
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button className="btn-ghost !text-xs" onClick={() => setConfirmDisable(true)} disabled={busy}>
                    Disable bridge
                  </button>
                ))}
            </div>
            {status?.enabled && (
              <p className="mt-1.5 text-micro text-ink-500">Rotating makes the previous token fail on its next request.</p>
            )}

            {token && (
              <div className="mt-4 rounded-lg border border-spark-500/30 bg-spark-500/5 p-3" role="status">
                <p className="text-caption text-ink-200">Copy this token now. It is not stored and will not be shown again.</p>
                <div className="mt-2 flex items-start gap-2">
                  <code className="flex-1 break-all rounded bg-ink-900 p-2 text-micro text-ink-100">{token}</code>
                  <button className="btn-ghost !text-micro" onClick={() => void copy()}>
                    {copied ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>
            )}

            {error && (
              <p className="mt-3 text-caption text-danger-300" role="alert">
                {error}
              </p>
            )}

            <section className="mt-5">
              <p className="text-micro uppercase tracking-[0.08em] text-ink-400">How to call it</p>
              <pre className="mt-1.5 overflow-x-auto rounded-md bg-ink-900 p-2.5 text-micro text-ink-300">
{`curl ${typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:8787"}/api/bridge/workspace \\
  -H "Authorization: Bearer <token>"`}
              </pre>
              <p className="mt-1 text-micro text-ink-500">
                Loopback only. Routes: workspace, sources, sources/:id, courses, courses/:id, and POST courses.
              </p>
            </section>

            <section className="mt-5">
              <div className="flex items-center justify-between">
                <p className="text-micro uppercase tracking-[0.08em] text-ink-400">Recent calls</p>
                <button className="text-micro text-spark-400 hover:text-spark-300" onClick={() => void refresh()}>
                  Refresh
                </button>
              </div>
              {(logQ.data?.entries.length ?? 0) === 0 ? (
                <p className="mt-1.5 text-micro text-ink-500">No calls yet.</p>
              ) : (
                <ul className="mt-1.5 space-y-1">
                  {(logQ.data?.entries ?? []).map((entry) => (
                    <li key={entry.id} className="flex items-baseline gap-2 text-micro">
                      <span className="w-20 shrink-0 whitespace-nowrap text-ink-500">{new Date(entry.at).toLocaleTimeString()}</span>
                      <span className={entry.status < 400 ? "text-ink-300" : "text-danger-300"}>
                        {entry.method} {entry.path} · {entry.status}
                      </span>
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
