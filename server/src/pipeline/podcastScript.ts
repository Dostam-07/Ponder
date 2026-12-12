import type { PodcastScript, PodcastTurn } from "@canvas-learn/shared";
import { verbatimQuote } from "./courseContent.js";

export const PODCAST_SYSTEM = `You write a short two-person podcast episode that teaches one topic from a source.
Output ONLY a JSON object, no markdown fences. Shape:
{"title":"...","turns":[{"speaker":"host","chapter":"...","text":"...","source_quote":"..."}]}

Rules:
- Two speakers: "host" is the curious learner who asks the questions a beginner would; "guest" explains.
- 10 to 16 turns, alternating naturally. Each turn is 1 to 3 sentences (about 20-55 words) that sound spoken, not written.
- 3 to 4 chapters. Give every turn a "chapter" label; consecutive turns with the same label form one chapter.
- The FIRST turn of each chapter includes "source_quote": a passage copied VERBATIM from the source (max 300 characters).
- Teach only what the source supports. If it does not cover something, the guest says so plainly.
- No markdown, no emoji, no sound-effect directions, no "[laughs]", no speaker names inside the text.`;

export function podcastPromptFor(input: { title: string; question: string; answer: string; focus?: string }): string {
  const answer = input.answer.replace(/\[\[|\]\]/g, "").slice(0, 6000);
  return [
    `Topic: ${input.title}`,
    `What the learner wants from this episode: ${input.question}`,
    input.focus ? `Extra focus: ${input.focus}` : "",
    `SOURCE (the only thing you may teach from):\n"""\n${answer}\n"""`,
    "Write the episode now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Spoken text must stay speakable: no bracket cues, markdown or emoji. */
export function speakableLine(text: string): string {
  return text
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*(?:laughs|music|pause|sighs)[^)]*\)/gi, " ")
    .replace(/[*_`#>]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Make every quoted passage real.
 *
 * A model paraphrase is replaced with the closest real sentence; when a chapter
 * opens without a quote, one is added from the source so each chapter stays
 * traceable to what was read.
 */
export function groundTurns(script: PodcastScript, source: string): PodcastScript {
  const plain = source.replace(/\[\[|\]\]/g, "").trim();
  const seenChapters = new Set<string>();
  const turns: PodcastTurn[] = [];
  for (const turn of script.turns) {
    const chapter = turn.chapter.trim().slice(0, 80);
    const first = !seenChapters.has(chapter);
    seenChapters.add(chapter);
    const text = speakableLine(turn.text);
    if (!text) continue;
    let quote = "";
    if (turn.source_quote?.trim()) quote = verbatimQuote(turn.source_quote, plain);
    else if (first && plain) quote = verbatimQuote(turns.length === 0 ? script.title : chapter, plain);
    turns.push({
      speaker: turn.speaker,
      chapter,
      text,
      ...(first && quote ? { source_quote: quote } : {}),
    });
  }
  return { title: script.title.slice(0, 100), turns };
}
