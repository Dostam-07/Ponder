import { LessonBlock, LessonContent, type CoursePlan, type Lesson } from "@canvas-learn/shared";

export const COURSE_PLAN_SYSTEM = `You design a short course for ONE learner, from the material they already have in one workspace.
Output ONLY a JSON object, no markdown fences. Shape:
{"title":"...","goal":"...","modules":[{"title":"...","lessons":[{"title":"...","objective":"...","est_minutes":3}]}]}

Rules:
- 3 to 5 modules; 2 to 5 lessons per module; at most 20 lessons total.
- Every lesson takes about 3 minutes and teaches exactly one idea.
- Order lessons so each one only needs what came before it.
- "objective" is one sentence describing what the learner can do afterwards.
- Stay inside the material when material is provided; do not invent topics it cannot support.
- No numbering in titles, no markdown, no emoji.`;

export function coursePlanPrompt(input: { topic?: string; grounding: string }): string {
  return [
    input.topic ? `Subject the learner asked for: ${input.topic}` : "",
    input.grounding
      ? `MATERIAL FROM THIS WORKSPACE (the course must be built from it):\n"""\n${input.grounding.slice(0, 12_000)}\n"""`
      : "No source material yet: design a short course on the subject from general knowledge.",
    "Design the course plan now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export const LESSON_SYSTEM = `You write ONE short lesson for a course, in plain teaching prose.
Output ONLY a JSON object, no markdown fences. Shape:
{"blocks":[
  {"type":"heading","text":"..."},
  {"type":"prose","text":"..."},
  {"type":"example","text":"..."},
  {"type":"callout","text":"..."},
  {"type":"source","quote":"...","label":"..."},
  {"type":"check","prompt":"...","answer":"...","concept":"..."}
]}

Rules:
- 4 to 9 blocks total. Start with a heading. Use prose for the explanation.
- Total prose is roughly 180-320 words: enough to learn from in about three minutes.
- At most one example and one callout.
- Include exactly one "source" block, and only when material is provided: "quote" must be copied VERBATIM from the material (max 300 characters).
- End with exactly one "check" block: a short question the learner answers in their own words, the expected answer in one sentence (max 300 characters), and a 1-3 word concept label used for review.
- Do not invent facts, numbers or quotations. No markdown, no emoji, no bullet symbols.`;

export function lessonPrompt(input: {
  courseTitle: string;
  goal: string;
  moduleTitle: string;
  lesson: Pick<Lesson, "title" | "objective">;
  grounding: string;
}): string {
  return [
    `Course: ${input.courseTitle}`,
    `Course goal: ${input.goal}`,
    `Module: ${input.moduleTitle}`,
    `Lesson: ${input.lesson.title}`,
    `Lesson objective: ${input.lesson.objective}`,
    input.grounding
      ? `MATERIAL FROM THIS WORKSPACE (quote it exactly in the source block):\n"""\n${input.grounding.slice(0, 10_000)}\n"""`
      : "No source material: teach from general knowledge and omit the source block.",
    "Write the lesson now.",
  ].join("\n\n");
}

/** Return the real passage from `source` closest to a requested (possibly paraphrased) quote. */
export function verbatimQuote(quote: string, source: string): string {
  const plain = source.replace(/\[\[|\]\]/g, "").replace(/\s+/g, " ").trim();
  const norm = (s: string) => s.toLowerCase().trim();
  const wanted = norm(quote);
  if (wanted && norm(plain).includes(wanted)) {
    const at = norm(plain).indexOf(wanted);
    return plain.slice(at, at + quote.length).trim();
  }
  const words = new Set(wanted.split(/\s+/).filter((w) => w.length > 4));
  const sentences = plain
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/^[A-Z][A-Za-z]?:\s+/, "").trim())
    .filter(Boolean);
  let best = sentences[0] ?? plain.slice(0, 240);
  let score = -1;
  for (const s of sentences) {
    let hits = 0;
    for (const w of norm(s).split(/\s+/)) if (words.has(w)) hits++;
    if (hits > score) {
      score = hits;
      best = s;
    }
  }
  return best.slice(0, 300).trim();
}

/**
 * Validate a model's lesson and make its quote honest:
 * - blocks must match the schema (invalid ones are dropped, never crash a job)
 * - a `source` block quote is replaced by a real passage when it is not verbatim
 * - a lesson with no prose/heading is rejected so the UI never shows an empty page
 */
export function prepareLessonContent(raw: unknown, grounding: string): LessonContent {
  const rawBlocks = (raw as { blocks?: unknown } | null)?.blocks;
  if (!Array.isArray(rawBlocks)) throw new Error("The model's lesson didn't match the expected shape — try again");

  // Small local models drift on length and block count far more often than they
  // get the idea wrong, so trim each block to its bound and drop only the ones
  // that still do not validate. A single over-long paragraph must not lose a lesson.
  const blocks: LessonContent["blocks"] = [];
  let sawSource = false;
  let checks = 0;
  for (const candidate of rawBlocks.slice(0, 14)) {
    if (!candidate || typeof candidate !== "object") continue;
    const block = { ...(candidate as Record<string, unknown>) };
    if (typeof block.text === "string") block.text = block.text.slice(0, 1600).trim();
    if (typeof block.quote === "string") block.quote = block.quote.slice(0, 400).trim();
    if (typeof block.label === "string") block.label = block.label.slice(0, 80).trim();
    if (typeof block.prompt === "string") block.prompt = block.prompt.slice(0, 400).trim();
    if (typeof block.answer === "string") block.answer = block.answer.slice(0, 800).trim();
    if (typeof block.concept === "string") block.concept = block.concept.slice(0, 80).trim();
    const parsed = LessonBlock.safeParse(block);
    if (!parsed.success) continue;
    if (parsed.data.type === "source") {
      if (sawSource || !grounding.trim()) continue;
      sawSource = true;
      blocks.push({ ...parsed.data, quote: verbatimQuote(parsed.data.quote, grounding) });
      continue;
    }
    if (parsed.data.type === "check") {
      // One checkpoint per lesson: more than that turns reading into a quiz.
      if (checks >= 1) continue;
      checks++;
    }
    blocks.push(parsed.data);
  }

  const hasTeaching = blocks.some((b) => b.type === "prose" || b.type === "heading");
  if (!hasTeaching) throw new Error("The model's lesson had no teaching content — try again");
  return { blocks, citations: [] };
}

/** Flatten a lesson's teaching text, used as the script source for its video. */
export function lessonPlainText(content: LessonContent): string {
  return content.blocks
    .map((b) => (b.type === "source" ? b.quote : b.type === "check" ? "" : b.text))
    .filter(Boolean)
    .join("\n\n");
}

export function coursePlanLessonCount(plan: CoursePlan): number {
  return plan.modules.reduce((n, m) => n + m.lessons.length, 0);
}
