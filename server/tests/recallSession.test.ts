import { describe, expect, it } from "vitest";
import { buildRecallSession, type RecallCandidate } from "../src/pipeline/recallSession.js";

const NOW = 1_800_000_000_000;
const canvas = "11111111-1111-4111-8111-111111111111";

function node(id: string, title: string, overrides: Partial<RecallCandidate> = {}): RecallCandidate {
  return {
    id,
    title,
    question: `What about ${title}?`,
    answer_text: `A complete explanation of ${title} that is long enough to be a real answer.`,
    review_due_at: NOW - 1000,
    review_times_reviewed: 0,
    ...overrides,
  };
}

describe("recall session", () => {
  it("builds at most five rounds and skips answers with no text", () => {
    const nodes = Array.from({ length: 7 }, (_, i) => node(`n${i}`, `Concept ${i}`));
    nodes.push(node("empty", "Empty answer", { answer_text: "   " }));
    const session = buildRecallSession(canvas, nodes, NOW);
    expect(session.rounds).toHaveLength(5);
    expect(session.rounds.some((r) => r.title === "Empty answer")).toBe(false);
    expect(session.rounds[0]!.prompt).toContain("from memory");
  });

  it("asks overdue answers before future ones, then the least reviewed", () => {
    const session = buildRecallSession(
      canvas,
      [
        node("future", "Future", { review_due_at: NOW + 86_400_000, review_times_reviewed: 0 }),
        node("reviewed", "Reviewed often", { review_due_at: NOW - 5000, review_times_reviewed: 9 }),
        node("due", "Due now", { review_due_at: NOW - 9000, review_times_reviewed: 1 }),
      ],
      NOW,
    );
    expect(session.rounds.map((r) => r.title)).toEqual(["Due now", "Reviewed often", "Future"]);
  });

  it("offers an easier spare answer for a weak result", () => {
    const session = buildRecallSession(
      canvas,
      [
        node("long", "Long concept", { answer_text: "x".repeat(900) }),
        node("short", "Short concept", { answer_text: "A short, simpler answer." }),
        node("second", "Second short", { answer_text: "Another short answer." }),
        node("fourth", "Fourth", { answer_text: "Another answer." }),
        node("fifth", "Fifth", { answer_text: "Another answer." }),
        node("sixth", "Sixth", { answer_text: "Another answer." }),
      ],
      NOW,
    );
    const round = session.rounds.find((r) => r.node_id === "long")!;
    expect(round.easier).not.toBeNull();
    expect(round.easier!.title).not.toBe("Long concept");
    expect(round.easier!.node_id).not.toBe("long");
  });

  it("never offers the same answer again as its own follow-up and dedupes titles", () => {
    const session = buildRecallSession(
      canvas,
      [node("a", "Same title"), node("b", "same title"), node("c", "Only answer")],
      NOW,
    );
    expect(session.rounds).toHaveLength(2);
    const ids = session.rounds.map((r) => r.node_id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const r of session.rounds) {
      if (r.easier) expect(r.easier.prompt).not.toBe(r.prompt);
    }
  });

  it("falls back to a narrower question on the same concept when no spare exists", () => {
    const session = buildRecallSession(canvas, [node("only", "Only concept")], NOW);
    expect(session.rounds[0]!.easier).not.toBeNull();
    expect(session.rounds[0]!.easier!.node_id).toBe("only");
    expect(session.rounds[0]!.easier!.prompt).toContain("single most important");
  });

  it("returns an honest empty plan when nothing has an answer", () => {
    const session = buildRecallSession(canvas, [node("x", "Empty", { answer_text: "" })], NOW);
    expect(session.rounds).toEqual([]);
    expect(session.total).toBe(0);
  });
});
