import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { CheckpointAttempt, CheckpointCheck, CheckpointSource, RemediationPlan, RemedialLesson, LessonBlock } from "@canvas-learn/shared";
import { SourceViewer } from "../thinking/SourceViewer";
import { api } from "../../lib/api";

interface Props {
  canvasId: string;
  sourceKind: CheckpointSource;
  sourceId: string;
  ord: number;
  check: CheckpointCheck;
  /** A previous answer for this checkpoint, if one exists. */
  attempt: CheckpointAttempt | null;
  onGraded: (attempt: CheckpointAttempt) => void;
  /** Open the source passage this checkpoint came from, when one exists. */
  onReview?: () => void;
  /** Jump to another lesson in the same course. */
  onOpenLesson?: (lessonId: string) => void;
  onContinue?: () => void;
  continueLabel?: string;
}

const VERDICT_STYLE: Record<CheckpointAttempt["verdict"], { label: string; className: string }> = {
  correct: { label: "Correct", className: "border-success-500/40 bg-success-500/10 text-success-300" },
  partial: { label: "Partly there", className: "border-warning-500/40 bg-warning-500/10 text-warning-300" },
  incorrect: { label: "Not yet", className: "border-danger-500/40 bg-danger-500/10 text-danger-300" },
};

/**
 * One checkpoint the learner answers in their own words.
 *
 * Grading happens on the server against the stored question, returns feedback and
 * writes spaced-repetition mastery for the concept. This component never decides
 * whether an answer is right.
 */
/** Write (once) and show a short explanation grounded in this workspace's sources. */
function RemedialBox({ canvasId, lessonId, concept }: { canvasId: string; lessonId: string; concept: string }) {
  const [requested, setRequested] = useState(false);
  const [viewer, setViewer] = useState<RemedialLesson["citations"][number]["citation"] | null>(null);
  const [error, setError] = useState("");
  const start = useMutation({
    mutationFn: () => api.createRemedial(canvasId, lessonId, concept),
    onSuccess: () => setRequested(true),
    onError: (e: Error) => setError(e.message),
  });
  const q = useQuery({
    queryKey: ["remedial", canvasId, lessonId, concept],
    queryFn: () => api.remedial(canvasId, lessonId, concept),
    enabled: requested,
    retry: false,
    refetchInterval: (query) => (query.state.data ? false : 2500),
  });
  const remedial = q.data ?? null;
  const citationByBlock = new Map(remedial?.citations.map((c) => [c.block_index, c.citation]) ?? []);

  if (!requested) {
    return (
      <button
        className="mt-2 text-body-sm text-spark-400 underline hover:text-spark-300"
        onClick={() => {
          setError("");
          start.mutate();
        }}
        disabled={start.isPending}
      >
        {start.isPending ? "Starting…" : "Explain this again, shorter"}
      </button>
    );
  }

  return (
    <div className="mt-2 border-t border-ink-700 pt-2">
      {error && <p className="text-xs text-danger-400">{error}</p>}
      {!remedial && !error && (
        <p className="text-xs text-ink-400">Writing a shorter explanation from your sources…</p>
      )}
      {remedial && (
        <>
          <p className="text-micro font-semibold uppercase tracking-[0.12em] text-ink-400">Explained again · from your sources</p>
          <div className="mt-1 space-y-1.5">
            {remedial.blocks.map((block: LessonBlock, i) => {
              if (block.type === "heading") {
                return (
                  <p key={i} className="text-body-sm font-medium text-ink-100">
                    {block.text}
                  </p>
                );
              }
              if (block.type === "example") {
                return (
                  <p key={i} className="text-body-sm leading-relaxed text-ink-300">
                    {block.text}
                  </p>
                );
              }
              if (block.type === "callout") {
                return (
                  <p key={i} className="text-body-sm leading-relaxed text-spark-300">
                    {block.text}
                  </p>
                );
              }
              if (block.type === "source" || block.type === "check") return null;
              const citation = citationByBlock.get(i);
              return (
                <p key={i} className="text-body-sm leading-relaxed text-ink-300">
                  {block.text}
                  {citation && (
                    <button
                      className="ml-1 text-micro text-spark-400 underline hover:text-spark-300"
                      onClick={() => setViewer(citation)}
                      title={`Open ${citation.label || "the source passage"}`}
                    >
                      [{citation.label || "source"}]
                    </button>
                  )}
                </p>
              );
            })}
          </div>
        </>
      )}
      {viewer && <SourceViewer canvasId={canvasId} citation={viewer} onClose={() => setViewer(null)} />}
    </div>
  );
}

/** After a miss: the earlier lesson that covers this concept, from stored rows only. */
function RemediationHint({
  canvasId,
  lessonId,
  concept,
  onOpenLesson,
}: {
  canvasId: string;
  lessonId: string;
  concept: string;
  onOpenLesson?: (lessonId: string) => void;
}) {
  const q = useQuery({
    queryKey: ["remediation", canvasId, lessonId, concept],
    queryFn: () => api.remediation(lessonId, canvasId, concept),
  });
  if (!q.data) return null;
  const plan: RemediationPlan = q.data;
  const mastery =
    plan.mastery.status === "new"
      ? "New concept for you."
      : plan.mastery.status === "lapsed"
        ? `Reviewed ${plan.mastery.times_reviewed}×; due for review.`
        : `Reviewed ${plan.mastery.times_reviewed}× so far.`;
  return (
    <div className="mt-2 rounded-lg border border-ink-700 bg-ink-900/60 px-2.5 py-2">
      <p className="text-micro font-semibold uppercase tracking-[0.12em] text-ink-400">Where to go next</p>
      {plan.target ? (
        <>
          <button
            className="mt-1.5 text-left text-body-sm text-spark-400 underline hover:text-spark-300"
            onClick={() => onOpenLesson?.(plan.target!.lesson_id)}
            disabled={!onOpenLesson}
          >
            Revisit “{plan.target.title}” · {plan.target.module_title}
          </button>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-400">{plan.target.reason}</p>
        </>
      ) : (
        <p className="text-micro text-ink-400 mt-1">{plan.note}</p>
      )}
      <p className="mt-1 text-micro text-ink-400">{mastery}</p>
      <RemedialBox canvasId={canvasId} lessonId={lessonId} concept={concept} />
    </div>
  );
}

export function CheckpointCard({ canvasId, sourceKind, sourceId, ord, check, attempt, onGraded, onReview, onOpenLesson, onContinue, continueLabel }: Props) {
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");

  const grade = useMutation({
    mutationFn: () =>
      api.gradeCheckpoint({ canvas_id: canvasId, source_kind: sourceKind, source_id: sourceId, ord, answer: answer.trim() }),
    onSuccess: (res) => {
      setError("");
      setAnswer("");
      onGraded(res.attempt);
    },
    onError: (e: Error) => setError(e.message),
  });

  const style = attempt ? VERDICT_STYLE[attempt.verdict] : null;

  return (
    <div className="rounded-lg border border-spark-500/30 bg-spark-500/5 p-3">
      <div className="flex items-center justify-between gap-2 mb-1">
        <p className="text-micro uppercase tracking-wider text-spark-400">Checkpoint · {check.concept}</p>
        {attempt && style && (
          <span className={`text-micro border rounded-full px-2 py-0.5 ${style.className}`}>{style.label}</span>
        )}
      </div>
      <p className="text-xs text-ink-100 leading-snug">{check.prompt}</p>

      {attempt ? (
        <>
          <p className="mt-2 text-body-sm leading-relaxed text-ink-200">{attempt.feedback}</p>
          <p className="mt-1.5 text-micro text-ink-400">You answered: “{attempt.answer}”</p>
          {onReview && attempt.verdict !== "correct" && (
            <button className="mt-1.5 text-body-sm text-spark-400 underline hover:text-spark-300" onClick={onReview}>
              Re-read the passage this came from
            </button>
          )}
          {sourceKind === "lesson" && attempt.verdict !== "correct" && (
            <RemediationHint canvasId={canvasId} lessonId={sourceId} concept={check.concept} onOpenLesson={onOpenLesson} />
          )}
          {onContinue && (
            <button className="btn-ghost !text-xs mt-2" onClick={onContinue}>
              {continueLabel ?? "Continue"}
            </button>
          )}
        </>
      ) : (
        <>
          <label className="block mt-2">
            <span className="sr-only">Your answer</span>
            <textarea
              className="w-full bg-ink-900 border border-ink-700 rounded-lg text-xs text-ink-100 px-2.5 py-2 focus:border-spark-500 focus:outline-none"
              rows={2}
              value={answer}
              maxLength={2000}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder="Answer in your own words…"
            />
          </label>
          <div className="flex items-center gap-2 mt-2">
            <button className="btn-primary !text-xs" disabled={answer.trim().length < 2 || grade.isPending} onClick={() => grade.mutate()}>
              {grade.isPending ? "Checking…" : "Check answer"}
            </button>
            {onContinue && (
              <button className="text-micro text-ink-400 hover:text-ink-200" onClick={onContinue} disabled={grade.isPending}>
                Skip for now
              </button>
            )}
          </div>
          {error && (
            <p role="alert" className="text-micro text-danger-400 mt-2">
              {error}
            </p>
          )}
          <p className="text-micro text-ink-500 mt-1.5">Grading uses the passage this moment came from; the concept joins your review queue.</p>
        </>
      )}
    </div>
  );
}
