import { useState } from "react";
import { useCanvasStore } from "../../stores/canvasStore";
import { CheckIcon, SparkleIcon } from "../ui/Icons";

interface MicroLessonData {
  id: string;
  canvasId: string;
  title: string;
  summary: string;
  completed: boolean;
  completedAt: number | null;
  durationMs: number;
  createdAt: number;
}

export function MicroLessonButton({
  canvasId,
}: {
  canvasId: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [completed, setCompleted] = useState(false);
  const canvasTitle = useCanvasStore((s) => s.canvasTitle);

  const handleStart = () => {
    if (completed) return;
    setIsOpen(true);
  };

  const handleComplete = () => {
    setCompleted(true);
    setIsOpen(false);
  };

  if (!canvasId) return null;

  const buttonText = completed ? "Lesson completed ✓" : "Start 3-min lesson";

  return (
    <div className="flex items-center gap-2">
      <button
        className={`btn-secondary w-full justify-start gap-2 ${completed ? "bg-amber-500/10 text-amber-400 border-amber-500/30" : ""}`}
        onClick={handleStart}
        disabled={completed}
        title={completed ? "Today's lesson completed" : "Start a 3-minute micro-lesson from this canvas"}
      >
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 6v6l4 2" />
        </svg>
        <span className="text-sm font-medium">{buttonText}</span>
        {completed && <CheckIcon className="w-4 h-4 text-amber-400" aria-hidden="true" />}
      </button>
      {!completed && (
        <button
          className="btn-ghost p-2"
          onClick={() => {
            alert("Micro-lesson panel coming soon! This would open a 3-minute timer with sections, progress tracking, and AI summary.");
          }}
          title="Preview micro-lesson panel"
          aria-label="Preview micro-lesson"
        >
          <svg className="w-4 h-4 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14l-6.18-3.25L8.81 9.27 2 9.27l5-4.87L12 2z" />
          </svg>
        </button>
      )}
    </div>
  );
}

// Minimal inline panel for demonstration
export function MicroLessonPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Micro lesson">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <aside className="absolute right-0 top-0 h-full w-full max-w-md popover-surface p-5 overflow-y-auto animate-slide-in">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" />
              <path d="M12 6v6l4 2" />
            </svg>
            <h2 className="text-sm font-medium text-ink-100">3-minute micro-lesson (Preview)</h2>
          </div>
          <button className="btn-ghost" onClick={onClose} aria-label="Close lesson">
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="mb-4">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs text-ink-400">Time remaining</span>
            <span className="text-xs font-mono tabular-nums text-amber-400">3:00</span>
          </div>
          <div className="h-1.5 bg-ink-700 rounded-full overflow-hidden">
            <div className="h-full bg-amber-400" style={{ width: "0%" }} />
          </div>
        </div>

        <div className="mb-4 p-3 rounded-lg bg-ink-800/50 border border-ink-700">
          <p className="text-xs text-ink-400 mb-1">Section 1 of 3</p>
          <h3 className="text-sm font-medium text-ink-100">Core concept</h3>
          <p className="text-xs text-ink-300 mt-1 line-clamp-3">This is a preview of the micro-lesson panel. The full implementation would include a 3-minute timer, sectioned content, progress tracking, and AI-generated summary.</p>
        </div>

        <div className="flex gap-2 mb-4">
          <button className="btn-ghost flex-1" disabled>
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
            </svg> Previous
          </button>
          <button className="btn-ghost flex-1">
            Next <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M9 18l6-6-6-6" />
            </svg>
          </button>
        </div>

        <div className="flex gap-2 mb-4">
          <button className="btn-primary flex-1 flex items-center justify-center gap-2">
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 5v14M16 5v14" />
            </svg> Start
          </button>
          <button className="btn-secondary">
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
            </svg> Reset
          </button>
        </div>

        <div className="mt-4 pt-3 border-t border-ink-700">
          <p className="text-xs text-ink-400 text-center">
            3 minutes of focused learning. No distractions.
          </p>
        </div>
      </aside>
    </div>
  );
}