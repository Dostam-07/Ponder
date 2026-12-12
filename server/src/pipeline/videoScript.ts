import type { VideoScript } from "@canvas-learn/shared";
import type { NodeEntity } from "@canvas-learn/shared";

export const VIDEO_SCRIPT_SYSTEM = `You write short educational explainer videos from ONE answer the learner already received.
Output ONLY a JSON object, no prose and no markdown fences. Shape:
{"title":"...","scenes":[{"title":"...","narration":"...","bullets":["..."],"source_quote":"...","check":{"prompt":"...","answer":"...","concept":"..."}}]}

Rules:
- 4 to 6 scenes, in the order a learner should hear them.
- "title": the slide headline, at most 8 words.
- "narration": what a narrator says, 1 to 3 short sentences (max 240 characters), plain spoken English, no markdown, no emoji, no bullet symbols.
- "bullets": 0 to 3 very short supporting lines (max 8 words each), taken from the answer. No new facts.
- "source_quote": a VERBATIM excerpt (max 200 characters) copied exactly from the answer that this scene explains.
- "check": one short question about THIS scene that the learner answers in their own words, the expected answer in one sentence (max 300 characters), and a 1-3 word concept label used for review.
- Never invent facts, numbers, names or examples that are not in the answer.
- If the answer contains an example, give it its own scene.`;

export function videoScriptPromptFor(input: { title: string; question: string; answer: string; focus?: string }): string {
  const answer = input.answer.replace(/\[\[|\]\]/g, "").slice(0, 6000);
  return [
    `Topic: ${input.title}`,
    `The learner's question: ${input.question}`,
    input.focus ? `Learner's focus for this video: ${input.focus}` : "",
    `ANSWER (the only source you may use):\n"""\n${answer}\n"""`,
    "Write the explainer script now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function videoScriptPrompt(node: NodeEntity, focus?: string): string {
  return videoScriptPromptFor({ title: node.title || node.question, question: node.question, answer: node.answer_text, focus });
}

const normalize = (s: string) => s.replace(/\[\[|\]\]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Keep every scene's quote honest: it must be a real excerpt of THIS answer.
 * When a model paraphrases instead of quoting, the scene falls back to a real
 * slice of the answer that shares the most words with the requested quote.
 */
export function groundScenes(script: VideoScript, answer: string): VideoScript {
  const plain = answer.replace(/\[\[|\]\]/g, "").replace(/\s+/g, " ").trim();
  const haystack = normalize(plain);
  const words = (s: string) => new Set(normalize(s).split(" ").filter((w) => w.length > 4));

  return {
    ...script,
    scenes: script.scenes.map((scene) => {
      const requested = scene.source_quote.replace(/\s+/g, " ").trim();
      if (requested && haystack.includes(normalize(requested))) {
        const at = haystack.indexOf(normalize(requested));
        // Return the original-cased slice from the plain answer for display.
        const approx = plain.slice(at, at + requested.length);
        return { ...scene, source_quote: approx.trim() || requested };
      }
      const wanted = words(requested || scene.title);
      const sentences = plain.split(/(?<=[.!?])\s+/);
      let best = sentences[0] ?? plain.slice(0, 200);
      let bestScore = -1;
      for (const sentence of sentences) {
        if (!sentence) continue;
        let score = 0;
        for (const w of words(sentence)) if (wanted.has(w)) score++;
        if (score > bestScore) {
          bestScore = score;
          best = sentence;
        }
      }
      return { ...scene, source_quote: best.slice(0, 240).trim() };
    }),
  };
}
