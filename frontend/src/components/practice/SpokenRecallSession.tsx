import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { RecallRound } from "@canvas-learn/shared";
import { api } from "../../lib/api";
import { useCanvasStore } from "../../stores/canvasStore";
import { useVoiceInput } from "../../hooks/useVoiceInput";
import { useSpeechStore } from "../../hooks/useSpeech";
import { usePrefs } from "../../hooks/usePrefs";
import { CloseIcon, MicIcon, PlayIcon, SpeakerIcon, StopIcon } from "../ui/Icons";

interface Props {
  open: boolean;
  onClose: () => void;
}

type Grade = {
  understanding: "strong" | "partial" | "weak";
  missing: string[];
  misconception: string;
  feedback: string;
  mastery_updated?: number;
};

type Outcome = { round: RecallRound; grade: Grade; followup: boolean };

const BADGE: Record<Grade["understanding"], { cls: string; label: string }> = {
  strong: { cls: "bg-success-500/20 text-success-400", label: "Strong recall" },
  partial: { cls: "bg-warning-500/20 text-warning-400", label: "Partial, some gaps" },
  weak: { cls: "bg-danger-400/20 text-danger-400", label: "Worth another look" },
};

/**
 * Spoken recall session (P1.5): a five-question loop over answers that are
 * actually due in this workspace. Ponder speaks the question, the learner
 * answers out loud (Web Speech) or types, and the server grader returns a
 * verdict and writes scoped mastery. A weak answer inserts one easier, earlier
 * question so the session adapts instead of moving on regardless.
 */
export function SpokenRecallSession({ open, onClose }: Props) {
  const canvasId = useCanvasStore((s) => s.canvasId);
  const speech = useSpeechStore();
  const { audio } = usePrefs();

  const plan = useQuery({
    queryKey: ["recall-session", canvasId],
    queryFn: () => api.recallSession(canvasId!),
    enabled: open && !!canvasId,
    staleTime: 0,
  });

  const [rounds, setRounds] = useState<RecallRound[] | null>(null);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [grade, setGrade] = useState<Grade | null>(null);
  const [outcomes, setOutcomes] = useState<Outcome[]>([]);
  const [recap, setRecap] = useState(false);
  const [followup, setFollowup] = useState(false);

  useEffect(() => {
    if (plan.data) {
      setRounds(plan.data.rounds.slice(0, 5));
      setIndex(0);
      setAnswer("");
      setGrade(null);
      setOutcomes([]);
      setRecap(false);
      setFollowup(false);
      setError("");
    }
  }, [plan.data]);

  const voice = useVoiceInput(
    useCallback((text: string) => {
      setAnswer((prev) => (prev.trim() ? `${prev.trim()} ${text.trim()}` : text.trim()));
    }, []),
  );

  // The session body only renders with a non-empty plan; this placeholder just
  // keeps the types honest before the plan query resolves.
  const round = rounds?.[index] ?? rounds?.[0] ?? { node_id: "", title: "", prompt: "", easier: null };
  const total = rounds?.length ?? 0;

  const stopSpeech = useCallback(() => {
    if (speech.state !== "idle") speech.stop();
  }, [speech]);

  // One utterance per round: replay is available, but the session never talks over the learner.
  useEffect(() => {
    if (!open || !round || recap || !audio.voiceResponses || !speech.supported) return;
    speech.speak({ id: `recall-${round.node_id}-${index}`, text: round.prompt, volume: audio.volume, rate: audio.rate });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, round?.node_id, index, recap]);

  const startAnswering = () => {
    stopSpeech();
    setError("");
    voice.start();
  };

  const submit = async () => {
    if (!round || !answer.trim()) return;
    setBusy(true);
    setError("");
    stopSpeech();
    try {
      const r = await api.submitRecall(round.node_id, answer.trim());
      setGrade(r);
      setOutcomes((prev) => [...prev, { round, grade: r, followup }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not grade that answer");
    } finally {
      setBusy(false);
    }
  };

  const next = () => {
    if (!rounds || !grade) return;
    let nextRounds = rounds;
    const insertEasier = grade.understanding === "weak" && !!round.easier;
    if (insertEasier) {
      const easier = round.easier!;
      nextRounds = [...rounds];
      nextRounds.splice(index + 1, 0, { node_id: easier.node_id, title: easier.title, prompt: easier.prompt, easier: null });
      if (nextRounds.length > 5) nextRounds = nextRounds.slice(0, 5);
      setRounds(nextRounds);
    }
    const last = index >= nextRounds.length - 1;
    setFollowup(insertEasier);
    setGrade(null);
    setAnswer("");
    setError("");
    if (last) setRecap(true);
    else setIndex(index + 1);
  };

  const restart = () => {
    setRecap(false);
    setIndex(0);
    setAnswer("");
    setGrade(null);
    setOutcomes([]);
    setFollowup(false);
    void plan.refetch();
  };

  const close = () => {
    stopSpeech();
    voice.cancel();
    onClose();
  };

  const counts = useMemo(() => {
    const base = { strong: 0, partial: 0, weak: 0 };
    for (const o of outcomes) base[o.grade.understanding] += 1;
    return base;
  }, [outcomes]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Spoken recall session">
      <div className="absolute inset-0 bg-black/40" onClick={close} aria-hidden="true" />
      <div className="popover-surface absolute left-1/2 top-1/2 max-h-[92vh] w-[min(46rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-body-sm font-semibold text-ink-100">Recall out loud</h2>
            <p className="mt-0.5 text-caption text-ink-400">Five questions from what is due in this workspace. Speak or type your answer.</p>
          </div>
          <button className="btn-ghost" onClick={close} aria-label="Close recall session" title="Close">
            <CloseIcon />
          </button>
        </div>

        {plan.isLoading ? (
          <p className="status-text mt-4">Choosing what to ask...</p>
        ) : plan.isError ? (
          <p role="alert" className="settings-notice is-error mt-4">Could not build a recall session. Close and try again.</p>
        ) : !rounds || rounds.length === 0 ? (
          <div className="mt-6 text-center">
            <p className="text-body-sm text-ink-200">Nothing is ready to recall yet.</p>
            <p className="mt-1 text-caption text-ink-400">Finish an answer in this workspace, then come back for a spoken round.</p>
            <button className="btn-primary mt-4" onClick={close}>Close</button>
          </div>
        ) : recap ? (
          <div className="mt-4">
            <p className="text-caption uppercase tracking-[0.1em] text-ink-400">Session recap</p>
            <p className="mt-1 text-lg font-semibold text-ink-100">
              {counts.strong} strong, {counts.partial} partial, {counts.weak} weak
            </p>
            <ul className="mt-3 space-y-2">
              {outcomes.map((o, i) => (
                <li key={`${o.round.node_id}-${i}`} className="flex items-start gap-2 border-b border-ink-700/60 pb-2 last:border-0">
                  <span className={`mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-micro ${BADGE[o.grade.understanding].cls}`}>{BADGE[o.grade.understanding].label}</span>
                  <div className="min-w-0">
                    <p className="truncate text-caption text-ink-200">
                      {o.followup ? "Easier follow-up: " : ""}
                      {o.round.title}
                    </p>
                    {o.grade.missing.length > 0 && <p className="text-micro text-ink-400">Left out: {o.grade.missing.slice(0, 2).join("; ")}</p>}
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-micro text-ink-500">
              Each verdict updated the review schedule for its answer and the concepts it covers.
            </p>
            <div className="mt-4 flex gap-2">
              <button className="btn-ghost border border-ink-600 rounded-lg px-3 py-2 text-caption" onClick={restart}>Start another set</button>
              <button className="btn-primary flex-1" onClick={close}>Done</button>
            </div>
          </div>
        ) : (
          <div className="mt-4">
            <div className="flex items-center justify-between text-micro text-ink-400">
              <span>
                Question {index + 1} of {total}
                {followup && <span className="ml-2 rounded-full bg-spark-500/15 px-1.5 py-0.5 text-spark-300">Easier follow-up</span>}
              </span>
              <span className="flex gap-1" aria-hidden="true">
                {rounds.map((_, i) => (
                  <span key={i} className={`h-1.5 w-5 rounded-full ${i < index ? "bg-spark-500" : i === index ? "bg-spark-400/70" : "bg-ink-700"}`} />
                ))}
              </span>
            </div>

            <div className="mt-3 rounded-xl border border-ink-700 bg-ink-900/60 p-4">
              <p className="text-body text-ink-100">{round.prompt}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  className="btn-ghost border border-ink-600 rounded-lg px-2.5 py-1.5 text-micro"
                  onClick={() => speech.speak({ id: `recall-${round.node_id}-${index}`, text: round.prompt, volume: audio.volume, rate: audio.rate })}
                  disabled={!speech.supported}
                >
                  <SpeakerIcon className="h-3.5 w-3.5" /> Hear it again
                </button>
                {speech.state !== "idle" && (
                  <button className="btn-ghost border border-ink-600 rounded-lg px-2.5 py-1.5 text-micro" onClick={stopSpeech}>
                    <StopIcon className="h-3.5 w-3.5" /> Stop speaking
                  </button>
                )}
              </div>
            </div>

            {!grade && (
              <>
                <div className="mt-3 flex items-center gap-2">
                  {voice.supported ? (
                    <button
                      className={`btn-secondary flex-1 !justify-center ${voice.state === "listening" ? "!border-danger-500/60 !text-danger-300" : ""}`}
                      onClick={voice.state === "listening" ? voice.stop : startAnswering}
                      disabled={busy || voice.state === "transcribing"}
                      aria-pressed={voice.state === "listening"}
                    >
                      {voice.state === "listening" ? (
                        <>
                          <StopIcon className="h-4 w-4" /> Stop and use this answer ({voice.duration}s)
                        </>
                      ) : voice.state === "transcribing" ? (
                        "Transcribing..."
                      ) : (
                        <>
                          <MicIcon className="h-4 w-4" /> Speak your answer
                        </>
                      )}
                    </button>
                  ) : (
                    <p className="text-caption text-ink-400">Speech input is not available in this browser. Type your answer instead.</p>
                  )}
                </div>

                {voice.state === "listening" && (
                  <p className="mt-2 text-caption italic text-ink-400" aria-live="polite">
                    {voice.interim || "Listening..."}
                  </p>
                )}
                {voice.error && (
                  <p role="alert" className="mt-2 text-caption text-danger-400">
                    {voice.error === "microphone-denied"
                      ? "The microphone is blocked. Allow it in the browser, or type your answer."
                      : voice.error === "no-speech"
                        ? "No speech was heard. Try again or type your answer."
                        : "Speech recognition failed. Type your answer instead."}
                  </p>
                )}

                <label className="mt-3 block">
                  <span className="mb-1 block text-micro uppercase tracking-[0.08em] text-ink-400">Your answer {voice.supported ? "(spoken or typed)" : ""}</span>
                  <textarea
                    className="input-bar w-full text-body"
                    rows={5}
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    disabled={busy}
                    placeholder="Say or write what you remember..."
                  />
                </label>
                {error && <p role="alert" className="mt-2 text-caption text-danger-400">{error}</p>}
                <button className="btn-primary mt-3 w-full" disabled={!answer.trim() || busy} onClick={() => void submit()}>
                  {busy ? "Checking against what you learned..." : "Check my recall"}
                </button>
              </>
            )}

            {grade && (
              <div className="mt-3" aria-live="polite">
                <span className={`inline-block rounded-full px-2 py-0.5 text-caption ${BADGE[grade.understanding].cls}`}>{BADGE[grade.understanding].label}</span>
                <p className="mt-2 text-body leading-relaxed text-ink-200">{grade.feedback}</p>
                {grade.missing.length > 0 && (
                  <div className="mt-2">
                    <p className="text-micro uppercase tracking-[0.08em] text-ink-400">You left out</p>
                    <ul className="mt-1 space-y-0.5">
                      {grade.missing.map((m, i) => (
                        <li key={i} className="text-caption text-ink-300">- {m}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {grade.misconception && (
                  <div className="mt-2 rounded-lg border border-danger-400/30 p-2.5">
                    <p className="text-micro uppercase tracking-[0.08em] text-danger-400">Misconception to watch</p>
                    <p className="mt-0.5 text-caption text-ink-200">{grade.misconception}</p>
                  </div>
                )}
                {grade.understanding === "weak" && round.easier && (
                  <p className="mt-2 text-caption text-ink-400">An easier follow-up is queued next: {round.easier.title}.</p>
                )}
                <div className="mt-3 flex gap-2">
                  <button
                    className="btn-ghost border border-ink-600 rounded-lg px-3 py-2 text-caption"
                    onClick={() => {
                      setGrade(null);
                      setAnswer("");
                    }}
                  >
                    Try again
                  </button>
                  <button className="btn-primary flex-1" onClick={next}>
                    {index >= (rounds.length - 1) ? "Finish and see recap" : "Next question"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
