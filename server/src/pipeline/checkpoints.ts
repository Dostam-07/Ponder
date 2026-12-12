import { z } from "zod";
import type { CheckpointVerdict } from "@canvas-learn/shared";

export const CHECKPOINT_GRADE_SYSTEM = `You grade one learner's short answer to a checkpoint question.
Output ONLY a JSON object, no markdown fences. Shape:
{"verdict":"correct","score":0.9,"feedback":"..."}

Verdicts:
- "correct": the answer contains the key idea of the expected answer.
- "partial": right direction, but a key part is missing or muddled.
- "incorrect": wrong, empty of relevant content, or off-topic.

Rules:
- Judge the idea, never the wording, spelling or grammar.
- "score" is 0 to 1 and must agree with the verdict (correct >= 0.75, partial 0.35-0.74, incorrect < 0.35).
- "feedback" is one or two short sentences addressed to the learner as "you": say what was right, then exactly what to add or fix. Never describe the learner in the third person, never repeat the question, never introduce facts beyond the expected answer.
- No emoji, no markdown, no restating the question.`;

export function checkpointGradePrompt(input: { prompt: string; expected: string; answer: string }): string {
  return [
    `Question: ${input.prompt}`,
    `Expected answer: ${input.expected}`,
    `Learner's answer: """${input.answer}"""`,
    "Grade it now.",
  ].join("\n\n");
}

const RawGrade = z.object({
  verdict: z.enum(["correct", "partial", "incorrect"]),
  score: z.number().min(0).max(1),
  feedback: z.string().min(1).max(600),
});

export interface CheckpointGrade {
  verdict: CheckpointVerdict;
  score: number;
  feedback: string;
}

/** Clamp a model's grade to the contract and keep score and verdict consistent. */
export function normalizeGrade(raw: unknown): CheckpointGrade {
  const parsed = RawGrade.safeParse(raw);
  if (!parsed.success) throw new Error("The grader's result didn't match the expected shape — try again");
  const feedback = parsed.data.feedback
    .replace(/[*_`#>]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
  let score = Math.round(parsed.data.score * 100) / 100;
  if (parsed.data.verdict === "correct") score = Math.max(0.75, score);
  else if (parsed.data.verdict === "partial") score = Math.min(0.74, Math.max(0.35, score));
  else score = Math.min(0.34, score);
  return { verdict: parsed.data.verdict, score, feedback: feedback || "Noted." };
}
