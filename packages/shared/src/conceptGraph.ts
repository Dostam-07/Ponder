import { z } from "zod";

/**
 * Workspace concept graph (roadmap P1.4).
 *
 * Every node and edge is DERIVED from rows the user already owns: lesson
 * titles/objectives, source concepts, answer key terms and the prerequisite
 * table. Nothing here is generated, so the graph cannot invent a concept or a
 * relationship. Each item carries the evidence rows it came from.
 */

export const ConceptKind = z.enum(["objective", "source_concept", "key_term"]);
export type ConceptKind = z.infer<typeof ConceptKind>;

export const ConceptEvidenceKind = z.enum(["lesson", "module", "course", "source", "node"]);
export type ConceptEvidenceKind = z.infer<typeof ConceptEvidenceKind>;

export const ConceptEvidence = z.object({
  kind: ConceptEvidenceKind,
  /** id of the row this came from (lesson, module, course, material or node) */
  id: z.string(),
  /** short human label, e.g. the lesson or source title */
  label: z.string(),
  /** the quotable detail: objective text, node answer excerpt, module path */
  detail: z.string().default(""),
  course_id: z.string().optional(),
  module_id: z.string().optional(),
  lesson_id: z.string().optional(),
  material_id: z.string().optional(),
  node_id: z.string().optional(),
});
export type ConceptEvidence = z.infer<typeof ConceptEvidence>;

export const GraphConcept = z.object({
  /** canonical lowercase key, stable across reloads */
  id: z.string(),
  label: z.string().max(120),
  kind: ConceptKind,
  /** number of independent evidence rows */
  weight: z.number().int().positive(),
  evidence: z.array(ConceptEvidence).max(20),
});
export type GraphConcept = z.infer<typeof GraphConcept>;

export const ConceptEdgeKind = z.enum(["prerequisite", "same_module", "same_answer", "same_source"]);
export type ConceptEdgeKind = z.infer<typeof ConceptEdgeKind>;

export const GraphEdge = z.object({
  from: z.string(),
  to: z.string(),
  kind: ConceptEdgeKind,
  weight: z.number().int().positive(),
  evidence: z.array(ConceptEvidence).max(10),
});
export type GraphEdge = z.infer<typeof GraphEdge>;

export const ConceptGraphFilters = z.object({
  courses: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      modules: z.array(z.object({ id: z.string(), title: z.string() })),
    }),
  ),
});
export type ConceptGraphFilters = z.infer<typeof ConceptGraphFilters>;

export const ConceptGraph = z.object({
  canvas_id: z.string().uuid(),
  canvas_title: z.string(),
  concepts: z.array(GraphConcept),
  edges: z.array(GraphEdge),
  filters: ConceptGraphFilters,
  /** true when the node or edge cap removed items */
  truncated: z.boolean(),
  /** the active filter, echoed back so the UI cannot drift from the response */
  scope: z.object({ course_id: z.string().nullable(), module_id: z.string().nullable() }),
});
export type ConceptGraph = z.infer<typeof ConceptGraph>;

/** Course rows the builder consumes (structural, no Drizzle types in shared). */
export type GraphLessonRow = {
  id: string;
  title: string;
  objective: string;
  module_id: string;
  course_id: string;
};

export type GraphModuleRow = {
  id: string;
  title: string;
  course_id: string;
  lessons: GraphLessonRow[];
};

export type GraphCourseRow = {
  id: string;
  title: string;
  modules: GraphModuleRow[];
};

/** Why a graph is empty, so the panel can say something true. */
export type ConceptGraphEmptyReason = "no_sources" | "no_course" | "filtered" | "no_exploration";
