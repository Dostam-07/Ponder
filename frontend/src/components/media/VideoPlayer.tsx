import { useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { CheckpointAttempt, VideoChapter } from "@canvas-learn/shared";
import type { MediaAssetView } from "../../lib/api";
import { api } from "../../lib/api";
import { CloseIcon, PlayIcon } from "../ui/Icons";
import { CheckpointCard } from "./CheckpointCard";

export interface VideoAskPayload {
  question: string;
  context_text: string;
  parent_id: string | null;
}

function mmss(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

interface Props {
  asset: MediaAssetView;
  canvasId: string;
  onBack?: () => void;
  onAsk: (payload: VideoAskPayload) => void;
}

/**
 * Player for a generated explainer.
 *
 * Chapters and transcript come from the render metadata; each chapter also
 * carries the verbatim passage of the source answer it explains. Playback pauses
 * at a chapter that has a checkpoint, grades the answer on the server and writes
 * mastery. "Ask about this moment" stays grounded in the same workspace.
 */
export function VideoPlayer({ asset, canvasId, onBack, onAsk }: Props) {
  const qc = useQueryClient();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pendingOrd, setPendingOrd] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState<Set<number>>(new Set());
  const [graded, setGraded] = useState<Record<number, CheckpointAttempt>>({});

  const chapters: VideoChapter[] = useMemo(
    () => (Array.isArray(asset.meta.chapters) ? (asset.meta.chapters as VideoChapter[]) : []),
    [asset.meta.chapters],
  );
  const sourceNodeId = typeof asset.meta.source_node_id === "string" ? asset.meta.source_node_id : null;

  const attemptsQ = useQuery({
    queryKey: ["checkpoints", canvasId, "video", asset.id],
    queryFn: () => api.checkpointAttempts(canvasId, "video", asset.id),
  });
  const attempts = useMemo(() => {
    const map: Record<number, CheckpointAttempt> = {};
    for (const a of attemptsQ.data?.attempts ?? []) map[a.ord] = a;
    return { ...map, ...graded };
  }, [attemptsQ.data, graded]);

  const seek = (ms: number) => {
    const el = videoRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, ms / 1000);
    void el.play().catch(() => undefined);
  };

  const onTime = () => {
    const el = videoRef.current;
    if (!el || chapters.length === 0) return;
    const ms = el.currentTime * 1000;
    const idx = chapters.findIndex((c) => ms >= c.start_ms && ms < c.end_ms);
    if (idx >= 0 && idx !== activeIndex) setActiveIndex(idx);

    // Pause just before a chapter with an unanswered checkpoint ends.
    if (pendingOrd === null && !el.paused) {
      const upcoming = chapters.find(
        (c) => c.check && !attempts[c.index] && !dismissed.has(c.index) && ms >= c.end_ms - 400 && ms < c.end_ms + 600,
      );
      if (upcoming) {
        el.pause();
        setPendingOrd(upcoming.index);
      }
    }
  };

  const pendingChapter = pendingOrd === null ? null : (chapters.find((c) => c.index === pendingOrd) ?? null);
  const pendingAttempt = pendingOrd === null ? null : (attempts[pendingOrd] ?? null);

  const continueFrom = (chapter: VideoChapter) => {
    setDismissed((prev) => new Set(prev).add(chapter.index));
    setPendingOrd(null);
    const resumeAt = Math.min(chapter.end_ms + 40, asset.duration_ms ?? chapter.end_ms);
    seek(resumeAt);
  };

  const askAbout = (chapter: VideoChapter) => {
    onAsk({
      question: `Explain this part of the video: "${chapter.title}"`,
      context_text: `${chapter.source_quote}\n\nWhat the video says here: ${chapter.narration}`,
      parent_id: sourceNodeId,
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        {onBack ? (
          <button className="btn-ghost !px-2 !py-1 text-xs text-ink-300" onClick={onBack}>
            ← All media
          </button>
        ) : (
          <span />
        )}
        <a className="text-xs text-spark-400 hover:text-spark-300" href={api.mediaDownloadUrl(asset.id, canvasId)} download>
          Download MP4
        </a>
      </div>

      <div className="rounded-lg overflow-hidden border border-ink-700 bg-black">
        <video
          ref={videoRef}
          className="w-full aspect-video"
          controls
          preload="metadata"
          src={api.mediaUrl(asset.id, canvasId)}
          onTimeUpdate={onTime}
          aria-label={`Video: ${asset.title}`}
        >
          <track kind="captions" srcLang="en" label="English" default src={api.captionsUrl(asset.id, canvasId)} />
        </video>
      </div>

      <div>
        <h3 className="text-sm font-medium text-ink-100">{asset.title}</h3>
        <p className="text-micro text-ink-400 mt-0.5">
          {mmss(asset.duration_ms ?? 0)} · {chapters.length} chapter{chapters.length === 1 ? "" : "s"} · generated from this workspace
        </p>
      </div>

      {pendingChapter?.check && (
        <CheckpointCard
          canvasId={canvasId}
          sourceKind="video"
          sourceId={asset.id}
          ord={pendingChapter.index}
          check={pendingChapter.check}
          attempt={pendingAttempt}
          onGraded={(attempt) => {
            setGraded((prev) => ({ ...prev, [pendingChapter.index]: attempt }));
            void qc.invalidateQueries({ queryKey: ["checkpoints", canvasId, "video", asset.id] });
          }}
          onContinue={() => continueFrom(pendingChapter)}
          continueLabel="Continue watching"
        />
      )}

      <div>
        <p className="text-micro uppercase tracking-wider text-ink-400 mb-1.5">Chapters</p>
        <ol className="space-y-1">
          {chapters.map((c, i) => (
            <li key={`${c.index}-${c.start_ms}`} className="flex items-center gap-1">
              <button
                className={`flex-1 flex items-start gap-2 text-left rounded-md px-2 py-1.5 transition-colors ${
                  i === activeIndex ? "bg-spark-500/10 text-ink-100" : "text-ink-300 hover:bg-ink-800"
                }`}
                onClick={() => seek(c.start_ms)}
                aria-current={i === activeIndex ? "true" : undefined}
              >
                <span className="text-micro tabular-nums text-ink-500 mt-0.5 w-8 shrink-0">{mmss(c.start_ms)}</span>
                <span className="text-xs leading-snug">{c.title}</span>
              </button>
              {c.check && (
                <button
                  className={`text-micro rounded-full border px-2 py-0.5 shrink-0 transition-colors ${
                    attempts[c.index]
                      ? "border-success-500/40 text-success-300"
                      : "border-spark-500/40 text-spark-400 hover:bg-spark-500/10"
                  }`}
                  onClick={() => {
                    videoRef.current?.pause();
                    setPendingOrd(c.index);
                  }}
                  title={attempts[c.index] ? "Review this checkpoint" : "Answer this checkpoint"}
                >
                  {attempts[c.index] ? "checkpoint" : "question"}
                </button>
              )}
            </li>
          ))}
        </ol>
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <p className="text-micro uppercase tracking-wider text-ink-400">Transcript</p>
          <div className="flex items-center gap-3">
            {typeof asset.meta.caption_path === "string" && (
              <a className="text-micro text-spark-400 hover:text-spark-300" href={api.captionsUrl(asset.id, canvasId)} download>
                Download .vtt
              </a>
            )}
            <p className="text-micro text-ink-500">Ask about any moment</p>
          </div>
        </div>
        <ul className="space-y-2">
          {chapters.map((c) => (
            <li key={`t-${c.index}`} className="border-l-2 border-ink-700 pl-3">
              <button className="text-left text-xs text-ink-200 hover:text-ink-100" onClick={() => seek(c.start_ms)}>
                {c.narration}
              </button>
              <div className="flex flex-wrap items-center gap-3 mt-1">
                <button
                  className="inline-flex items-center gap-1 text-micro text-spark-400 hover:text-spark-300"
                  onClick={() => askAbout(c)}
                  title="Ask Ponder about this moment - grounded in the passage it came from"
                >
                  <PlayIcon className="w-3 h-3" /> Ask about this moment
                </button>
                {c.source_quote && (
                  <span className="text-micro text-ink-500 line-clamp-1 max-w-[22rem]" title={c.source_quote}>
                    from: {c.source_quote}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
        {chapters.length === 0 && <p className="text-xs text-ink-400">This video has no chapter metadata.</p>}
      </div>

      <p className="text-micro text-ink-500 flex items-center gap-1.5">
        <CloseIcon className="w-3 h-3" aria-hidden="true" />
        Questions stay in this workspace and appear on the canvas.
      </p>
    </div>
  );
}
