import type { BlockCitation, LessonBlock, RetrievedChunk } from "@canvas-learn/shared";
import { LessonBlock as LessonBlockSchema } from "@canvas-learn/shared";
import { attributeBlocks } from "./citations.js";

export const REMEDIAL_SYSTEM = `You write a SHORT remedial explanation for a learner who just missed one checkpoint.

Rules:
- Write 3 to 5 blocks total. Start with one "heading" that names the idea in plain words.
- Then 2 to 4 blocks using only "prose", "example" or "callout". Do not write checks, exams, or quizzes.
- Explain the idea again in a different way from the lesson: smaller steps, one concrete example.
- Use ONLY facts that appear in the source passages. Never add outside facts, numbers, names or dates.
- Address the learner as "you". Be direct and calm; do not scold them for missing the check.
- Include at least one sentence copied word-for-word from a passage (that is what gets cited).
- Do not add facts that are absent from the passages; when unsure, repeat what the passage says instead.

Return JSON only, exactly: {"blocks":[{"type":"heading","text":"..."},{"type":"prose","text":"..."}]}`;

export function remedialPrompt(input: { concept: string; lessonTitle: string; grounding: string }): string {
  return `Concept the learner missed: ${input.concept}
Lesson they were reading: ${input.lessonTitle}

Source passages (the only allowed material):
${input.grounding || "(no passages)"}

Write the remedial explanation as JSON.`;
}

/**
 * Validate generated blocks and attach citations that point at real passages.
 *
 * Returns null when the model produced nothing usable or when not one block can
 * be traced to the source — an uncited explanation is not shown as if it were
 * grounded.
 */
export function normalizeRemedial(
  raw: unknown,
  chunks: RetrievedChunk[],
): { blocks: LessonBlock[]; citations: BlockCitation[] } | null {
  if (!raw || typeof raw !== "object") return null;
  const blocksRaw = (raw as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocksRaw)) return null;

  const blocks: LessonBlock[] = [];
  for (const b of blocksRaw.slice(0, 5)) {
    if (b && typeof b === "object" && (b as { type?: unknown }).type === "check") continue;
    const parsed = LessonBlockSchema.safeParse(b);
    if (parsed.success && parsed.data.type !== "check") blocks.push(parsed.data);
  }
  if (blocks.length < 2) return null;
  if (blocks[0]!.type !== "heading") return null;

  const citations = attributeBlocks(blocks, chunks);
  if (citations.length === 0) return null;
  return { blocks, citations };
}
