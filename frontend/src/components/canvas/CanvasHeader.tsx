import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useCanvasStore } from "../../stores/canvasStore";
import { PaletteIcon, ChevronRightIcon } from "../ui/Icons";
import { MicroLessonButton } from "../learning/MicroLesson";

interface Props {
  onOpenPersonalize: () => void;
  personalizeOpen: boolean;
}

/**
 * Contextual canvas header: the REAL canvas title from store state,
 * inline-editable (existing rename API), always visible while panning/scrolling.
 */
export function CanvasHeader({ onOpenPersonalize, personalizeOpen }: Props) {
  const canvasId = useCanvasStore((s) => s.canvasId);
  const title = useCanvasStore((s) => s.canvasTitle);
  const renameLocal = useCanvasStore((s) => s.renameCanvas);
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  const rename = useMutation({
    mutationFn: (t: string) => api.renameCanvas(canvasId ?? "", t),
    onSuccess: (_res, t) => {
      renameLocal(t);
      qc.invalidateQueries({ queryKey: ["canvases"] });
    },
  });

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  if (!canvasId) return null;

  const startEdit = () => {
    setValue(title);
    setEditing(true);
  };

  const commit = () => {
    setEditing(false);
    const t = value.trim();
    if (t && t !== title) rename.mutate(t);
  };

  const displayTitle = title.trim() ? title : "Untitled canvas";

  return (
    <div className="absolute top-4 left-4 z-10 flex items-center gap-2 max-w-[calc(100%-14rem)] lg:max-w-[calc(100%-24rem)]">
      {/* breadcrumb: Canvases / <title> - real title from state */}
      <nav
        className="flex min-w-0 items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900/95 py-1.5 pl-3 pr-2"
        aria-label="Canvas location"
      >
        <a href="#/canvases" className="shrink-0 text-sm text-ink-500 transition-ui hover:text-ink-300" title="Back to canvas history">
          Canvases
        </a>
        <ChevronRightIcon className="w-3 h-3 text-ink-500 shrink-0" aria-hidden="true" />
        {editing ? (
          <input
            ref={inputRef}
            className="w-40 border-b border-spark-500 bg-transparent text-base font-medium text-ink-100 focus:outline-none sm:w-64"
            value={value}
            aria-label="Canvas title"
            onChange={(e) => setValue(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              if (e.key === "Escape") setEditing(false);
            }}
          />
        ) : (
          <button
            className="flex min-w-0 items-center gap-1.5 text-base font-medium text-ink-100 transition-ui hover:text-spark-400"
            onClick={startEdit}
            title="Rename canvas"
            aria-label={`Rename canvas ${displayTitle}`}
          >
            <span className="truncate max-w-[10rem] sm:max-w-[16rem]">{displayTitle}</span>
          </button>
        )}
      </nav>

      {/* Personalize entry - opens the drawer */}
      <button
        className={`btn-ghost flex items-center gap-1.5 rounded-lg border border-ink-700 bg-ink-900/95 px-3 py-2 text-sm ${
          personalizeOpen ? "text-spark-400" : "text-ink-400 hover:text-ink-200"
        }`}
        onClick={onOpenPersonalize}
        title="Personalize how Ponder teaches you"
        aria-label="Personalize learning"
        aria-expanded={personalizeOpen}
        aria-haspopup="dialog"
      >
        <PaletteIcon className="w-3.5 h-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">Personalize</span>
      </button>

      {rename.isPending && <span className="text-xs text-ink-500">Renaming…</span>}
      <MicroLessonButton canvasId={canvasId} />
    </div>
  );
}