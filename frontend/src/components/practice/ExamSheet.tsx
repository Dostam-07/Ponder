import { useState } from "react";
import type { ExamGradeResponse, ExamQuestion, Exercise } from "@canvas-learn/shared";
import { api } from "../../lib/api";
import { CloseIcon, PracticeIcon } from "../ui/Icons";
import { useCanvasStore } from "../../stores/canvasStore";

type Phase = "idle" | "loading" | "active" | "done" | "error";

type Result = {
  q: ExamQuestion;
  correct: boolean;
  partial: boolean;
  score: number;
  feedback: string;
  concept: string;
  rubric: string;
};

/** Objective types are scored locally; free text is graded by the server API. */
function localGrade(ex: Exercise, response: unknown): { correct: boolean; partial: boolean; score: number; feedback: string } {
  switch (ex.type) {
    case "multiple_choice": {
      const correct = response === ex.correct_index;
      return { correct, partial: false, score: correct ? 1 : 0, feedback: correct ? "Correct." : ex.explanation };
    }
    case "fill_blank": {
      const correct = typeof response === "string" && response.trim().toLowerCase() === ex.answer.trim().toLowerCase();
      return { correct, partial: false, score: correct ? 1 : 0, feedback: correct ? "Correct." : ex.explanation };
    }
    case "order_steps": {
      const correct = Array.isArray(response) && ex.steps.every((s, i) => response[i] === s);
      return { correct, partial: false, score: correct ? 1 : 0, feedback: correct ? "Correct." : ex.explanation };
    }
    default:
      return { correct: false, partial: false, score: 0, feedback: "" };
  }
}

function reorder(steps: string[]): string[] {
  const a = [...steps];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const VERDICT = {
  strong: { cls: "bg-success-500/20 text-success-400", label: "Strong" },
  partial: { cls: "bg-warning-500/20 text-warning-400", label: "Partial" },
  weak: { cls: "bg-danger-400/20 text-danger-400", label: "Needs review" },
} as const;

/**
 * Exam simulation (P1.6): questions come from real explored topics and are
 * weighted toward weak areas. Objective answers score client-side, free text is
 * graded by the server against the model answer with partial credit, and the
 * final list shows the grader's feedback plus the rubric. Results are stored
 * and feed scoped mastery.
 */
export function ExamSheet({ onClose }: { onClose: () => void }) {
  const canvasId = useCanvasStore((s) => s.canvasId);
  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState("");
  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [idx, setIdx] = useState(0);
  const [response, setResponse] = useState<unknown>(null);
  const [shuffled, setShuffled] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [grading, setGrading] = useState(false);
  const [grade, setGrade] = useState<ExamGradeResponse | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [saved, setSaved] = useState(false);

  const start = () => {
    if (!canvasId) {
      setPhase("error");
      setError("Open a workspace first: an exam is generated from one workspace's answers.");
      return;
    }
    setPhase("loading");
    setError("");
    api
      .generateExam(5, canvasId)
      .then((r) => {
        if (!r.questions.length) {
          setPhase("error");
          setError("Could not generate questions from what you have explored yet.");
          return;
        }
        setQuestions(r.questions);
        setIdx(0);
        setResults([]);
        setSaved(false);
        setGrade(null);
        setPhase("active");
        prepare(r.questions[0]!);
      })
      .catch((e: Error) => {
        setPhase("error");
        setError(e.message);
      });
  };

  const q = questions[idx];
  const ex = q?.exercise;

  const prepare = (question: ExamQuestion) => {
    setResponse(null);
    setRevealed(false);
    setGrade(null);
    setError("");
    if (question.exercise.type === "order_steps") setShuffled(reorder(question.exercise.steps));
  };

  const isFreeText = (t: Exercise["type"]) => t === "short_answer" || t === "scenario";

  const finish = (all: Result[]) => {
    setPhase("done");
    if (!canvasId || saved) return;
    setSaved(true);
    api
      .submitExam({
        canvas_id: canvasId,
        answers: all.map((r) => ({
          topic: r.q.topic,
          correct: r.correct,
          partial: r.partial,
          score: r.score,
          feedback: r.feedback,
          concept: r.concept,
          question: r.q.exercise.question,
        })),
      })
      .catch(() => {}); // the exam is complete either way; history just misses this run
  };

  const submit = async () => {
    if (!q || !ex || !canvasId) return;
    setError("");
    let result: { correct: boolean; partial: boolean; score: number; feedback: string; concept: string; rubric: string };
    if (isFreeText(ex.type)) {
      setGrading(true);
      try {
        const g = await api.gradeExam({ canvas_id: canvasId, topic: q.topic, exercise: ex, response: response as string });
        setGrade(g);
        result = { correct: g.correct, partial: g.partial, score: g.score, feedback: g.feedback, concept: g.concept || q.topic, rubric: g.rubric };
      } catch (e) {
        setError(e instanceof Error ? e.message : "Grading failed. Try again.");
        setGrading(false);
        return;
      } finally {
        setGrading(false);
      }
    } else {
      const g = localGrade(ex, response);
      setGrade({ ...g, concept: q.topic, rubric: "" });
      result = { ...g, concept: q.topic, rubric: "" };
    }
    const next = [...results, { q, ...result }];
    setResults(next);
    setRevealed(true);
  };

  const advance = () => {
    if (idx + 1 < questions.length) {
      setIdx(idx + 1);
      prepare(questions[idx + 1]!);
    } else {
      finish(results);
    }
  };

  const verdictFor = (r: Result) => (r.correct ? VERDICT.strong : r.partial ? VERDICT.partial : VERDICT.weak);
  const score = results.length ? results.reduce((n, r) => n + r.score, 0) / results.length : 0;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Test me">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside className="popover-surface absolute right-0 top-0 h-full w-full max-w-xl animate-slide-in overflow-y-auto p-5">
        <div className="mb-1 flex items-start justify-between gap-3">
          <h2 className="text-body-sm font-medium text-ink-100">Test me</h2>
          <button className="btn-ghost" onClick={onClose} aria-label="Close exam" title="Close">
            <CloseIcon />
          </button>
        </div>

        {phase === "idle" && (
          <div className="py-10 text-center">
            <PracticeIcon className="ponder-mark mx-auto mb-3 h-8 w-8 opacity-60" aria-hidden="true" />
            <p className="text-body-sm text-ink-200">An exam from what you have explored.</p>
            <p className="mx-auto mt-1.5 max-w-sm text-caption text-ink-400">
              Five questions from this workspace, weighted toward areas you have missed. Short answers are graded against a model answer,
              with partial credit and the rubric shown.
            </p>
            <button className="btn-primary mt-4" onClick={start}>
              Start exam
            </button>
          </div>
        )}

        {phase === "loading" && <p className="status-text">Writing your exam...</p>}

        {phase === "error" && (
          <div className="py-10 text-center">
            <p className="text-body-sm text-ink-200">{error || "Something went wrong."}</p>
            <button className="btn-primary mt-4" onClick={start}>
              Try again
            </button>
          </div>
        )}

        {phase === "active" && q && ex && (
          <>
            <p className="mb-2 text-caption text-ink-400">
              Question {idx + 1} of {questions.length} · {q.topic}
            </p>
            <div className="node-card p-4">
              <p className="text-body-sm text-ink-100">{ex.question}</p>

              {ex.type === "multiple_choice" && (
                <div className="mt-3 space-y-1.5">
                  {ex.options.map((opt, i) => (
                    <button
                      key={i}
                      className={`block w-full rounded-lg border px-3 py-2 text-left text-body-sm transition-colors ${
                        response === i ? "border-spark-500 bg-spark-500/10 text-ink-100" : "border-ink-600 text-ink-300 hover:border-spark-500/60"
                      }`}
                      onClick={() => setResponse(i)}
                      disabled={revealed}
                      aria-pressed={response === i}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              )}

              {ex.type === "fill_blank" && (
                <input
                  className="input-bar mt-3 w-full"
                  placeholder="Fill in the blank..."
                  aria-label="Your answer"
                  value={typeof response === "string" ? response : ""}
                  onChange={(e) => setResponse(e.target.value)}
                  disabled={revealed}
                />
              )}

              {ex.type === "order_steps" && (
                <ol className="mt-3 space-y-1.5">
                  {shuffled.map((s, i) => (
                    <li key={s} className="flex items-center gap-2">
                      <span className="w-5 text-caption text-ink-400">{i + 1}.</span>
                      <span className="flex-1 text-caption text-ink-200">{s}</span>
                      {!revealed && (
                        <span className="flex flex-col">
                          <button
                            className="text-micro text-ink-400 hover:text-spark-400"
                            aria-label={`Move ${s} up`}
                            disabled={i === 0}
                            onClick={() => {
                              const next = [...shuffled];
                              [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                              setShuffled(next);
                              setResponse(next);
                            }}
                          >
                            ▲
                          </button>
                          <button
                            className="text-micro text-ink-400 hover:text-spark-400"
                            aria-label={`Move ${s} down`}
                            disabled={i === shuffled.length - 1}
                            onClick={() => {
                              const next = [...shuffled];
                              [next[i], next[i + 1]] = [next[i + 1]!, next[i]!];
                              setShuffled(next);
                              setResponse(next);
                            }}
                          >
                            ▼
                          </button>
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              )}

              {(ex.type === "short_answer" || ex.type === "scenario") && (
                <textarea
                  className="input-bar mt-3 w-full text-body"
                  rows={4}
                  placeholder="Write your answer..."
                  aria-label="Your answer"
                  value={typeof response === "string" ? response : ""}
                  onChange={(e) => setResponse(e.target.value)}
                  disabled={grading || revealed}
                />
              )}
            </div>

            {error && (
              <p role="alert" className="mt-2 text-caption text-danger-400">
                {error}
              </p>
            )}

            {revealed && grade && (
              <div className="mt-3" aria-live="polite">
                <span className={`inline-block rounded-full px-2 py-0.5 text-caption ${grade.correct ? VERDICT.strong.cls : grade.partial ? VERDICT.partial.cls : VERDICT.weak.cls}`}>
                  {grade.correct ? VERDICT.strong.label : grade.partial ? `${VERDICT.partial.label} credit (60%)` : VERDICT.weak.label}
                </span>
                {grade.feedback && <p className="mt-2 text-body-sm leading-relaxed text-ink-200">{grade.feedback}</p>}
                {grade.rubric && (
                  <div className="mt-2 rounded-lg border border-ink-700 p-2.5">
                    <p className="text-micro uppercase tracking-[0.08em] text-ink-400">What a strong answer includes</p>
                    <p className="mt-1 text-caption text-ink-300">{grade.rubric}</p>
                  </div>
                )}
                {ex.explanation && !isFreeText(ex.type) && <p className="mt-2 border-l-2 border-ink-600 pl-2 text-caption text-ink-300">{ex.explanation}</p>}
              </div>
            )}

            <div className="mt-4 flex gap-2">
              {!revealed ? (
                <button
                  className="btn-primary flex-1"
                  disabled={grading || response === null || (typeof response === "string" && !response.trim())}
                  onClick={() => void submit()}
                >
                  {grading ? "Grading your answer..." : "Submit answer"}
                </button>
              ) : (
                <button className="btn-primary flex-1" onClick={advance}>
                  {idx + 1 < questions.length ? "Next question" : "See results"}
                </button>
              )}
            </div>
          </>
        )}

        {phase === "done" && (
          <div>
            <p className="text-body-sm text-ink-100">
              {results.filter((r) => r.correct).length} of {results.length} fully correct · {Math.round(score * 100)}% credit
            </p>
            <div className="mt-3 space-y-2">
              {results.map((r, i) => {
                const v = verdictFor(r);
                return (
                  <div key={i} className="node-card p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="flex-1 text-caption text-ink-200">{r.q.exercise.question}</p>
                      <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-micro ${v.cls}`}>{v.label}</span>
                    </div>
                    {r.feedback && <p className="mt-1 text-micro text-ink-400">{r.feedback}</p>}
                    {r.rubric ? (
                      <details className="mt-1.5">
                        <summary className="cursor-pointer text-micro text-ink-400">Show the rubric</summary>
                        <p className="mt-1 text-micro text-ink-300">{r.rubric}</p>
                      </details>
                    ) : (
                      <p className="mt-1 text-micro text-ink-400">{r.q.exercise.explanation}</p>
                    )}
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-micro text-ink-400">
              These answers are saved in this workspace and fed into spaced review, so missed concepts resurface sooner.
            </p>
            <button className="btn-primary mt-4 w-full" onClick={onClose}>
              Done
            </button>
          </div>
        )}
      </aside>
    </div>
  );
}
