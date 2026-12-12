import { describe, expect, it } from "vitest";
import { buildConceptGraph, normalizeConcept, type ConceptGraphInput } from "../src/pipeline/conceptGraph.js";

const canvas = { id: "11111111-1111-4111-8111-111111111111", title: "Photosynthesis" };

function input(overrides: Partial<ConceptGraphInput> = {}): ConceptGraphInput {
  return {
    canvas,
    courses: [
      {
        id: "course-1",
        title: "Photosynthesis basics",
        modules: [
          {
            id: "module-1",
            title: "Light and carbon",
            course_id: "course-1",
            lessons: [
              { id: "lesson-1", title: "Light reactions", objective: "Explain how light becomes chemical energy", module_id: "module-1", course_id: "course-1" },
              { id: "lesson-2", title: "Calvin cycle", objective: "Describe carbon fixation", module_id: "module-1", course_id: "course-1" },
            ],
          },
        ],
      },
    ],
    sources: [{ id: "source-1", title: "Biology notes", concepts: ["chlorophyll", "Chloroplast"] }],
    nodes: [
      { id: "node-1", title: "How light is captured", key_terms: ["Chlorophyll", "Thylakoid"] },
      { id: "node-2", title: "Where sugar is made", key_terms: ["Calvin cycle", "Stroma"] },
    ],
    prerequisites: [{ lesson_id: "lesson-2", prerequisite_lesson_id: "lesson-1" }],
    ...overrides,
  };
}

describe("concept graph", () => {
  it("merges the same concept across lessons, sources and answers", () => {
    const graph = buildConceptGraph(input());
    const chlorophyll = graph.concepts.find((c) => c.id === "chlorophyll");
    expect(chlorophyll).toBeDefined();
    // One source mention plus one answer term -> two independent rows.
    expect(chlorophyll!.weight).toBe(2);
    expect(chlorophyll!.kind).toBe("source_concept");
    expect(chlorophyll!.evidence.map((e) => e.kind).sort()).toEqual(["node", "source"]);
  });

  it("prefers an approved lesson objective over a source or answer mention", () => {
    const graph = buildConceptGraph(
      input({
        sources: [{ id: "source-1", title: "Biology notes", concepts: ["calvin cycle"] }],
      }),
    );
    const calvin = graph.concepts.find((c) => c.id === "calvin cycle")!;
    expect(calvin.kind).toBe("objective");
    expect(calvin.evidence.some((e) => e.kind === "lesson" && e.detail === "Describe carbon fixation")).toBe(true);
    expect(calvin.evidence.some((e) => e.kind === "source")).toBe(true);
    expect(calvin.evidence.some((e) => e.kind === "node")).toBe(true);
  });

  it("keeps prerequisite direction and cites both lessons", () => {
    const graph = buildConceptGraph(input());
    const edge = graph.edges.find((e) => e.kind === "prerequisite")!;
    expect(edge.from).toBe("light reactions");
    expect(edge.to).toBe("calvin cycle");
    expect(edge.evidence.some((e) => e.lesson_id === "lesson-1")).toBe(true);
    expect(edge.evidence.some((e) => e.lesson_id === "lesson-2")).toBe(true);
  });

  it("connects consecutive lessons with the module as evidence", () => {
    const graph = buildConceptGraph(input());
    const edge = graph.edges.find((e) => e.kind === "same_module")!;
    expect(edge).toBeDefined();
    expect(edge.evidence.some((e) => e.kind === "module" && e.id === "module-1")).toBe(true);
    expect(edge.from).toBe("light reactions");
    expect(edge.to).toBe("calvin cycle");
  });

  it("adds co-occurrence edges with the answer and source they came from", () => {
    const graph = buildConceptGraph(input());
    const answerEdge = graph.edges.find((e) => e.kind === "same_answer" && [e.from, e.to].includes("thylakoid"))!;
    expect(answerEdge.evidence[0]!.node_id).toBe("node-1");
    const sourceEdge = graph.edges.find((e) => e.kind === "same_source")!;
    expect(sourceEdge.evidence[0]!.material_id).toBe("source-1");
    expect([sourceEdge.from, sourceEdge.to].sort()).toEqual(["chlorophyll", "chloroplast"]);
  });

  it("filters by course and module without leaving dangling edges", () => {
    const graph = buildConceptGraph(input({ courseId: "course-1", moduleId: "module-1" }));
    expect(graph.scope).toEqual({ course_id: "course-1", module_id: "module-1" });
    const ids = new Set(graph.concepts.map((c) => c.id));
    // Source/answer-only concepts are not anchored in the course, so they drop out.
    expect(ids.has("light reactions")).toBe(true);
    expect(ids.has("calvin cycle")).toBe(true);
    expect(ids.has("thylakoid")).toBe(false);
    for (const e of graph.edges) {
      expect(ids.has(e.from)).toBe(true);
      expect(ids.has(e.to)).toBe(true);
    }
    const unfiltered = buildConceptGraph(input());
    expect(unfiltered.concepts.length).toBeGreaterThan(graph.concepts.length);
  });

  it("never invents a concept for an empty workspace", () => {
    const graph = buildConceptGraph(input({ courses: [], sources: [], nodes: [], prerequisites: [] }));
    expect(graph.concepts).toEqual([]);
    expect(graph.edges).toEqual([]);
    expect(graph.filters.courses).toEqual([]);
    expect(graph.truncated).toBe(false);
  });

  it("normalizes labels so punctuation variants merge", () => {
    expect(normalizeConcept("  Calvin Cycle! ")).toBe("calvin cycle");
    expect(normalizeConcept("ATP / NADPH")).toBe("atp nadph");
    expect(normalizeConcept("a")).toBe("a");
  });
});
