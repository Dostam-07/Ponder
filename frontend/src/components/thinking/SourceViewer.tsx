import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Citation } from "@canvas-learn/shared";
import { formatTimestamp } from "@canvas-learn/shared";
import { api } from "../../lib/api";

interface Props {
  canvasId: string;
  citation: Citation;
  onClose: () => void;
}

const KIND_LABEL: Record<string, string> = {
  text: "Text",
  url: "Web page",
  pdf: "PDF",
  image: "Image",
  docx: "Word",
  pptx: "Slides",
  epub: "Book",
  youtube: "Video",
  audio: "Recording",
};

/** The real passage behind a citation, with the cited words highlighted. */
export function SourceViewer({ canvasId, citation, onClose }: Props) {
  const q = useQuery({
    queryKey: ["excerpt", canvasId, citation.material_id, citation.start_char, citation.end_char],
    queryFn: () => api.materialExcerpt(citation.material_id, canvasId, citation.start_char, citation.end_char),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const data = q.data;

  // Seek to the citation's moment when the recording metadata is ready. Playback
  // still needs a click (browsers block autoplay), so nothing surprises the reader.
  const seekToCitation = () => {
    const el = audioRef.current;
    if (!el || citation.at_ms == null) return;
    el.currentTime = Math.max(0, citation.at_ms / 1000);
  };

  const localStart = data ? Math.max(0, citation.start_char - data.window_start) : 0;
  const localEnd = data ? Math.max(localStart, citation.end_char - data.window_start) : 0;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Source passage">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden="true" />
      <aside className="absolute inset-y-0 right-0 w-full max-w-lg bg-ink-900 border-l border-ink-700 shadow-2xl flex flex-col">
        <header className="flex items-start justify-between gap-3 px-4 py-3 border-b border-ink-700">
          <div className="min-w-0">
            <p className="text-micro uppercase tracking-wider text-ink-500">
              {data ? KIND_LABEL[data.kind] ?? "Source" : "Source"}
              {data?.page ? ` · page ${data.page}` : data?.at_ms != null ? ` · ${formatTimestamp(data.at_ms)}` : ""}
            </p>
            <h3 className="text-sm text-ink-100 truncate">{data?.title ?? citation.material_title}</h3>
          </div>
          <button className="btn-ghost !text-xs shrink-0" onClick={onClose} aria-label="Close source viewer">
            Close
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-4 py-3">
          {q.isLoading && <p className="text-xs text-ink-400">Opening the source…</p>}
          {q.isError && (
            <p role="alert" className="text-xs text-danger-400">
              {q.error instanceof Error ? q.error.message : "Could not open that source"}
            </p>
          )}
          {data && (
            <>
              {data.kind === "audio" && (
                <div className="mb-3 rounded-xl border border-ink-700 bg-ink-850 p-2.5">
                  <audio
                    ref={audioRef}
                    controls
                    preload="metadata"
                    className="w-full"
                    src={api.materialAudioUrl(data.material_id, canvasId)}
                    onLoadedMetadata={seekToCitation}
                  >
                    Your browser cannot play this recording.
                  </audio>
                  {citation.at_ms != null && (
                    <button
                      type="button"
                      className="mt-1.5 text-caption text-spark-400 hover:text-spark-300"
                      onClick={() => {
                        seekToCitation();
                        void audioRef.current?.play().catch(() => {});
                      }}
                    >
                      Play from {formatTimestamp(citation.at_ms)}
                    </button>
                  )}
                </div>
              )}
              <blockquote className="text-micro italic text-ink-400 border-l-2 border-spark-500/40 pl-2 mb-3">
                “{citation.quote}”
              </blockquote>
              <p className="text-micro text-ink-500 mb-1 tabular-nums">
                {data.page
                  ? `Page ${data.page}`
                  : data.at_ms != null
                    ? `Starts at ${formatTimestamp(data.at_ms)} in the recording`
                    : "Passage"}{" "}
                · characters {data.start_char}-{data.end_char}
                {data.window_start > 0 ? " · showing surrounding text" : ""}
              </p>
              <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-ink-300">
                {data.text.slice(0, localStart)}
                <mark className="bg-spark-500/25 text-ink-100 rounded-sm px-0.5">
                  {data.text.slice(localStart, localEnd)}
                </mark>
                {data.text.slice(localEnd)}
              </pre>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
