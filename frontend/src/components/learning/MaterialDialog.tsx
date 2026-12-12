import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { PlusIcon, CloseIcon } from "../ui/Icons";

type Mode = "text" | "url" | "file";

const RECORDING_EXTS = ["mp3", "m4a", "aac", "wav", "ogg", "oga", "opus", "flac", "mp4", "m4v", "webm", "mov", "mkv"];

function isRecording(filename: string): boolean {
  const ext = filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
  return RECORDING_EXTS.includes(ext);
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** When set, the material is attached to this canvas (null/undefined = global source). */
  canvasId?: string | null;
  canvasTitle?: string;
  onAdded: () => void;
}

/**
 * Add study material - paste text, a web link, or upload a file
 * (.txt / .md / .html / .pdf; the server extracts readable text).
 * Shared by the Library and the Source Explorer (the latter pre-attaches a canvas).
 */
export function MaterialDialog({ open, onClose, canvasId, canvasTitle, onAdded }: Props) {
  const [mode, setMode] = useState<Mode>("text");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileB64, setFileB64] = useState("");
  const [error, setError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setTitle("");
    setText("");
    setUrl("");
    setFileName("");
    setFileB64("");
    setError("");
  };

  const close = () => {
    reset();
    onClose();
  };

  const add = useMutation<unknown, Error, void>({
    mutationFn: () => {
      // Sources always belong to a workspace - never a global bucket.
      if (!canvasId) throw new Error("Open a workspace before adding a source");
      return mode === "text"
        ? api.createMaterial({ kind: "text", title: title || undefined, content: text, canvas_id: canvasId })
        : mode === "url"
          ? api.createMaterial({ kind: "url", url, canvas_id: canvasId })
          : isRecording(fileName)
            ? api.transcribeMaterial(fileName, fileB64, canvasId)
            : api.uploadMaterial(fileName, fileB64, canvasId);
    },
    onSuccess: () => {
      reset();
      onAdded();
      onClose();
    },
    onError: (e: Error) => setError(e.message),
  });

  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 25 * 1024 * 1024) {
      setError("File too large (max 25 MB)");
      return;
    }
    setError("");
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      setFileName(f.name);
      setFileB64(dataUrl.slice(dataUrl.indexOf(",") + 1));
    };
    reader.onerror = () => setError("Could not read that file");
    reader.readAsDataURL(f);
  };

  if (!open) return null;

  const ready =
    mode === "text" ? text.trim().length > 0 : mode === "url" ? url.trim().length > 0 : fileB64.length > 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Add study material">
      <div className="absolute inset-0 bg-black/50" onClick={close} aria-hidden="true" />
      <div className="relative popover-surface w-full max-w-lg p-5">
        <div className="flex items-start justify-between mb-3">
          <div>
            <h3 className="text-sm font-medium text-ink-100">
              {canvasId ? `Add source to ${canvasTitle ? `“${canvasTitle}”` : "this canvas"}` : "Add study material"}
            </h3>
            <p className="text-xs text-ink-400 mt-0.5">
              {canvasId ? "Attached to this canvas - answers here can be grounded in it." : "Global source - available to every canvas."}
            </p>
          </div>
          <button className="btn-ghost" onClick={close} aria-label="Close" title="Close">
            <CloseIcon />
          </button>
        </div>

        <div className="flex gap-1 mb-3" role="tablist" aria-label="Material type">
          {(["text", "url", "file"] as const).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => {
                setMode(m);
                setError("");
              }}
              className={`text-xs rounded-full px-3 py-1 border transition-colors ${
                mode === m ? "border-spark-500 bg-spark-500/15 text-spark-400" : "border-ink-700 text-ink-300"
              }`}
            >
              {m === "text" ? "Paste text" : m === "url" ? "Web link" : "Upload file"}
            </button>
          ))}
        </div>

        {mode === "text" ? (
          <>
            <input className="input-bar w-full mb-2" placeholder="Title (optional)" aria-label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
            <textarea className="input-bar w-full" rows={7} placeholder="Paste your notes, transcript, or any study text…" aria-label="Material text" value={text} onChange={(e) => setText(e.target.value)} />
          </>
        ) : mode === "url" ? (
          <div>
            <input className="input-bar w-full" placeholder="https://example.com/article - or a YouTube link" aria-label="Web address" value={url} onChange={(e) => setUrl(e.target.value)} type="url" />
            <p className="text-micro text-ink-500 mt-1.5">
              A page link stores its readable text. A YouTube link tries the video's captions, but YouTube increasingly blocks those
              for local apps - if it does, paste the transcript from “Show transcript” as text instead.
            </p>
          </div>
        ) : (
          <button
            className="w-full border border-dashed border-ink-600 hover:border-spark-500 rounded-lg p-6 text-center transition-colors"
            onClick={() => fileRef.current?.click()}
          >
            <PlusIcon className="w-4 h-4 mx-auto mb-1.5 opacity-60" />
            {fileName ? (
              <span className="text-xs text-spark-400">{fileName}</span>
            ) : (
              <span className="text-xs text-ink-300">
                Choose a file - <span className="text-ink-400">.pdf, .docx, .pptx, .epub, .txt, .md, .html</span>, or a recording
                <span className="text-ink-400"> (.mp3, .m4a, .wav, .mp4, .webm)</span>
              </span>
            )}
            <input
              ref={fileRef}
              type="file"
              accept=".txt,.md,.markdown,.html,.htm,.pdf,.docx,.pptx,.epub,.mp3,.m4a,.wav,.ogg,.flac,.mp4,.webm,.mov"
              className="hidden"
              aria-label="Material file"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </button>
        )}

        {mode === "file" && isRecording(fileName) && (
          <p className="text-micro text-ink-500 mt-1.5">
            This recording is transcribed on this machine with Whisper, then indexed like any other source. Nothing is uploaded.
            It appears under Your sources when the transcript is ready.
          </p>
        )}

        {error && <p className="text-xs text-danger-400 mt-2">{error}</p>}
        <div className="flex justify-end mt-3">
          <button
            className="btn-primary"
            disabled={add.isPending || !ready}
            onClick={() => {
              setError("");
              add.mutate();
            }}
          >
            {add.isPending ? "Saving…" : mode === "file" && isRecording(fileName) ? "Transcribe recording" : "Save source"}
          </button>
        </div>
      </div>
    </div>
  );
}
