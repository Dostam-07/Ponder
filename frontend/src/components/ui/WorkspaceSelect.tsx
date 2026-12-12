import type { CanvasEntity } from "@canvas-learn/shared";

interface Props {
  canvases: CanvasEntity[];
  value: string | null;
  onChange: (id: string) => void;
  /** Describes what is being scoped, e.g. "Review". Used for the accessible label. */
  label: string;
  className?: string;
}

/**
 * One-workspace-at-a-time selector for the index pages. Deliberately not an
 * "All workspaces" toggle: knowledge, sources and progress are never merged.
 */
export function WorkspaceSelect({ canvases, value, onChange, label, className = "" }: Props) {
  if (canvases.length === 0) return null;
  return (
    <label className={`inline-flex items-center gap-2 text-xs text-ink-400 ${className}`}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">Workspace</span>
      <select
        className="bg-ink-850 border border-ink-700 rounded-lg text-ink-100 text-xs px-2.5 py-1.5 max-w-[15rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60"
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
      >
        {canvases.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
    </label>
  );
}
