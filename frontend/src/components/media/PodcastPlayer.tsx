import { useMemo, useRef, useState } from "react";
import type { PodcastChapter, PodcastTranscriptLine } from "@canvas-learn/shared";
import { api, type MediaAssetView } from "../../lib/api";

export interface PodcastAskPayload {
  question: string;
  context_text: string;
  parent_id: string | null;
}

interface Props {
  asset: MediaAssetView;
  canvasId: string;
  onAsk: (payload: PodcastAskPayload) => void;
}

function clock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** Play an episode, jump by chapter or line, and ask about any line. */
export function PodcastPlayer({ asset, canvasId, onAsk }: Props) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);

  const chapters: PodcastChapter[] = useMemo(
    () => (Array.isArray(asset.meta.chapters) ? (asset.meta.chapters as PodcastChapter[]) : []),
    [asset.meta.chapters],
  );
  const transcript: PodcastTranscriptLine[] = useMemo(
    () => (Array.isArray(asset.meta.transcript) ? (asset.meta.transcript as PodcastTranscriptLine[]) : []),
    [asset.meta.transcript],
  );
  const sourceNodeId = typeof asset.meta.source_node_id === "string" ? asset.meta.source_node_id : null;

  const activeLine = useMemo(() => {
    if (transcript.length === 0) return null;
    return transcript.find((l) => time >= l.start_ms && time < l.end_ms) ?? transcript[transcript.length - 1]!;
  }, [transcript, time]);
  const activeChapter = useMemo(
    () => chapters.find((c) => time >= c.start_ms && time < c.end_ms) ?? chapters[0] ?? null,
    [chapters, time],
  );

  const seek = (ms: number) => {
    const el = audioRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, ms / 1000);
    setTime(ms);
    void el.play();
  };

  const ask = () => {
    if (!activeLine) return;
    const quote = activeChapter?.source_quote?.trim();
    onAsk({
      question: `Explain this part of the episode: "${activeLine.text.slice(0, 180)}"`,
      context_text: [quote ? `Passage the episode came from: ${quote}` : "", `Line (${activeLine.speaker}): ${activeLine.text}`]
        .filter(Boolean)
        .join("\n\n"),
      parent_id: sourceNodeId,
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-100 truncate">{asset.title || "Episode"}</p>
        <a className="text-micro text-spark-400 hover:text-spark-300 shrink-0" href={api.mediaDownloadUrl(asset.id, canvasId)} download>
          Download MP3
        </a>
      </div>

      <audio
        ref={audioRef}
        className="w-full"
        controls
        preload="metadata"
        src={api.mediaUrl(asset.id, canvasId)}
        onTimeUpdate={(e) => setTime(Math.round(e.currentTarget.currentTime * 1000))}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      >
        <track kind="captions" src={api.captionsUrl(asset.id, canvasId)} srcLang="en" label="Transcript" default />
      </audio>

      <p className="text-micro text-ink-500">
        {clock(time)} / {clock(asset.duration_ms ?? 0)} · {chapters.length} chapters · {transcript.length} lines
        {asset.meta.single_voice === true ? " · one voice installed" : ""}
      </p>

      {chapters.length > 0 && (
        <section>
          <p className="text-micro uppercase tracking-wider text-ink-400 mb-1">Chapters</p>
          <ol className="space-y-1">
            {chapters.map((c) => {
              const active = activeChapter?.index === c.index;
              return (
                <li key={c.index}>
                  <button
                    className={`w-full text-left flex items-center gap-2 rounded px-2 py-1 text-micro transition-colors ${
                      active ? "bg-spark-500/10 text-spark-300" : "text-ink-300 hover:bg-ink-800"
                    }`}
                    onClick={() => seek(c.start_ms)}
                    title={`Jump to ${clock(c.start_ms)}`}
                  >
                    <span className="tabular-nums text-ink-500 w-9 shrink-0">{clock(c.start_ms)}</span>
                    <span className="truncate">{c.title}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {transcript.length > 0 && (
        <section>
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-3">
              <p className="text-micro uppercase tracking-wider text-ink-400">Transcript</p>
              {typeof asset.meta.caption_path === "string" && (
                <a
                  className="text-micro text-spark-400 hover:text-spark-300"
                  href={api.captionsUrl(asset.id, canvasId)}
                  download
                >
                  Download .vtt
                </a>
              )}
            </div>
            <button
              className="text-micro text-spark-400 hover:text-spark-300 disabled:text-ink-600"
              onClick={ask}
              disabled={!activeLine}
              title={playing ? "Ask about the line playing now" : "Ask about the selected line"}
            >
              Ask about this moment
            </button>
          </div>
          <ul className="max-h-64 overflow-y-auto space-y-0.5 pr-1">
            {transcript.map((line, i) => {
              const active = activeLine === line;
              return (
                <li key={i}>
                  <button
                    className={`w-full text-left rounded px-2 py-1.5 transition-colors ${active ? "bg-spark-500/10" : "hover:bg-ink-800"}`}
                    onClick={() => seek(line.start_ms)}
                    aria-label={`Play from ${clock(line.start_ms)}: ${line.text.slice(0, 60)}`}
                  >
                    <span className="text-micro text-ink-500 tabular-nums mr-1.5">{clock(line.start_ms)}</span>
                    <span className={`text-micro uppercase mr-1.5 ${line.speaker === "host" ? "text-info-400" : "text-success-400"}`}>
                      {line.speaker}
                    </span>
                    <span className={`text-micro leading-snug ${active ? "text-ink-100" : "text-ink-300"}`}>{line.text}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
