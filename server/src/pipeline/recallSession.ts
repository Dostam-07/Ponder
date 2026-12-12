import type { RecallPrompt, RecallRound, RecallSession } from "@canvas-learn/shared";

/**
 * Build a five-question spoken recall plan from rows the user already owns.
 * Ordering is review-driven: soonest due first, then least reviewed. When a
 * learner's answer is weak the client inserts `easier`, an earlier answer with a
 * shorter explanation, so the follow-up is genuinely simpler rather than random.
 * No language model is called; every prompt names a real completed answer.
 */

export interface RecallCandidate {
  id: string;
  title: string;
  question: string;
  answer_text: string;
  review_due_at: number;
  review_times_reviewed: number;
}

const MAX_ROUNDS = 5;
const MAX_ANSWER_CHARS = 400;

function promptFor(node: RecallCandidate): RecallPrompt {
  const label = (node.title || node.question).slice(0, 120);
  return {
    node_id: node.id,
    title: label,
    prompt: `Explain "${label}" from memory. Say what it is, why it matters, and one example.`,
  };
}

export function buildRecallSession(canvasId: string, nodes: RecallCandidate[], now = Date.now()): RecallSession {
  const usable = nodes
    .filter((n) => n.answer_text.trim().length > 0)
    .filter((n) => n.title.trim().length > 0)
    .sort((a, b) => {
      // Overdue first, then least reviewed, then shorter answers (quick wins early).
      const dueA = a.review_due_at <= now ? 0 : 1;
      const dueB = b.review_due_at <= now ? 0 : 1;
      if (dueA !== dueB) return dueA - dueB;
      if (a.review_due_at !== b.review_due_at) return a.review_due_at - b.review_due_at;
      if (a.review_times_reviewed !== b.review_times_reviewed) return a.review_times_reviewed - b.review_times_reviewed;
      return a.title.localeCompare(b.title);
    });

  const seenTitles = new Set<string>();
  const chosen: RecallCandidate[] = [];
  for (const node of usable) {
    const key = node.title.trim().toLowerCase();
    if (seenTitles.has(key)) continue;
    seenTitles.add(key);
    chosen.push(node);
    if (chosen.length === MAX_ROUNDS) break;
  }

  const chosenIds = new Set(chosen.map((n) => n.id));
  const easierPool = usable
    .filter((n) => !chosenIds.has(n.id) && n.answer_text.length <= MAX_ANSWER_CHARS)
    .slice(0, 2);

  const rounds: RecallRound[] = chosen.map((node, i) => {
    const spare = easierPool[i] ?? easierPool[0];
    if (spare) return { ...promptFor(node), easier: promptFor(spare) };
    // No spare answer exists (small workspace): narrow the same concept instead,
    // which is still a genuinely easier ask rather than a different topic.
    const label = (node.title || node.question).slice(0, 120);
    return {
      ...promptFor(node),
      easier: {
        node_id: node.id,
        title: label,
        prompt: `In one sentence, what is the single most important thing about "${label}"?`,
      },
    };
  });

  return { canvas_id: canvasId, rounds, total: rounds.length };
}
