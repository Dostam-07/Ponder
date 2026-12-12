import type {
  ConceptEvidence,
  ConceptGraph,
  ConceptKind,
  GraphConcept,
  GraphCourseRow,
  GraphEdge,
} from "@canvas-learn/shared";

/**
 * Pure builder for the workspace concept graph (P1.4).
 *
 * Sources, in trust order: lesson titles/objectives (the course the user
 * approved), source concepts (the user's own uploads), answer key terms (the
 * user's exploration). Edges come from the prerequisite table, module order,
 * co-occurrence inside one answer, or co-occurrence inside one source.
 * No language model is involved, so an edge always has a row behind it.
 */

export interface ConceptGraphLesson {
  id: string;
  title: string;
  objective: string;
  module_id: string;
  course_id: string;
}

export interface ConceptGraphModule {
  id: string;
  title: string;
  course_id: string;
  lessons: ConceptGraphLesson[];
}

export interface ConceptGraphSource {
  id: string;
  title: string;
  concepts: string[];
}

export interface ConceptGraphNodeRow {
  id: string;
  title: string;
  key_terms: string[];
}

export interface ConceptGraphInput {
  canvas: { id: string; title: string };
  courses: GraphCourseRow[];
  sources: ConceptGraphSource[];
  nodes: ConceptGraphNodeRow[];
  /** lesson_id -> prerequisite lesson ids, from lesson_prerequisites */
  prerequisites: { lesson_id: string; prerequisite_lesson_id: string }[];
  courseId?: string | null;
  moduleId?: string | null;
}

const MAX_CONCEPTS = 60;
const MAX_EDGES = 140;
const MAX_SOURCE_CONCEPTS = 10;
const MAX_ANSWER_TERMS = 5;

/** Canonical key: lowercase, punctuation collapsed, whitespace trimmed. */
export function normalizeConcept(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s'-]+|[\s'-]+$/g, "")
    .slice(0, 120)
    .trim();
}

function evidenceKey(e: ConceptEvidence): string {
  return `${e.kind}:${e.id}:${e.detail.slice(0, 80)}`;
}

function addEvidence(list: ConceptEvidence[], e: ConceptEvidence): void {
  const key = evidenceKey(e);
  if (!list.some((x) => evidenceKey(x) === key)) list.push(e);
}

interface Draft {
  id: string;
  label: string;
  kind: ConceptKind;
  evidence: ConceptEvidence[];
}

const KIND_RANK: Record<ConceptKind, number> = { objective: 0, source_concept: 1, key_term: 2 };

function mergeDraft(
  map: Map<string, Draft>,
  rawLabel: string,
  kind: ConceptKind,
  evidence: ConceptEvidence,
): Draft | null {
  const id = normalizeConcept(rawLabel);
  if (id.length < 3) return null;
  let d = map.get(id);
  if (!d) {
    d = { id, label: rawLabel.trim().slice(0, 120), kind, evidence: [] };
    map.set(id, d);
  }
  if (KIND_RANK[kind] < KIND_RANK[d.kind]) d.kind = kind;
  addEvidence(d.evidence, evidence);
  return d;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

function addEdge(
  map: Map<string, GraphEdge>,
  from: string,
  to: string,
  kind: GraphEdge["kind"],
  evidence: ConceptEvidence[],
): void {
  if (from === to) return;
  const directed = kind === "prerequisite";
  const key = `${kind}:${directed ? `${from}>${to}` : pairKey(from, to)}`;
  let edge = map.get(key);
  if (!edge) {
    edge = { from, to, kind, weight: 0, evidence: [] };
    map.set(key, edge);
  }
  for (const e of evidence) addEvidence(edge.evidence, e);
  edge.weight = edge.evidence.length;
}

export function buildConceptGraph(input: ConceptGraphInput): ConceptGraph {
  const drafts = new Map<string, Draft>();
  const lessonConcept = new Map<string, string>(); // lesson id -> concept id

  // 1. Lessons: the approved plan is the strongest evidence.
  for (const course of input.courses) {
    for (const mod of course.modules) {
      for (const lesson of mod.lessons) {
        const ev: ConceptEvidence = {
          kind: "lesson",
          id: lesson.id,
          label: lesson.title,
          detail: lesson.objective,
          course_id: course.id,
          module_id: mod.id,
          lesson_id: lesson.id,
        };
        const d = mergeDraft(drafts, lesson.title, "objective", ev);
        if (d) lessonConcept.set(lesson.id, d.id);
      }
    }
  }

  // 2. Source concepts from the user's own uploads.
  for (const source of input.sources) {
    for (const concept of source.concepts.slice(0, MAX_SOURCE_CONCEPTS)) {
      mergeDraft(drafts, concept, "source_concept", {
        kind: "source",
        id: source.id,
        label: source.title,
        detail: "",
        material_id: source.id,
      });
    }
  }

  // 3. Key terms from completed answers.
  const nodeTerms = new Map<string, string[]>();
  for (const node of input.nodes) {
    const ids: string[] = [];
    // Older answers may carry no key terms; the answer title is still a real
    // concept the user explored, so it stands in rather than dropping the node.
    const terms = node.key_terms.length > 0 ? node.key_terms : [node.title];
    for (const term of terms.slice(0, MAX_ANSWER_TERMS)) {
      const d = mergeDraft(drafts, term, "key_term", {
        kind: "node",
        id: node.id,
        label: node.title,
        detail: node.title,
        node_id: node.id,
      });
      if (d) ids.push(d.id);
    }
    nodeTerms.set(node.id, [...new Set(ids)]);
  }

  // 4. Material term groups, for same_source edges.
  const sourceTerms = new Map<string, string[]>();
  for (const source of input.sources) {
    const ids = source.concepts
      .slice(0, MAX_SOURCE_CONCEPTS)
      .map((c) => normalizeConcept(c))
      .filter((id) => drafts.has(id));
    sourceTerms.set(source.id, [...new Set(ids)]);
  }

  // Optional course/module scope: keep only concepts anchored in that course.
  let scopedIds: Set<string> | null = null;
  if (input.courseId || input.moduleId) {
    scopedIds = new Set<string>();
    for (const d of drafts.values()) {
      const anchored = d.evidence.some(
        (e) =>
          (!input.courseId || e.course_id === input.courseId) &&
          (!input.moduleId || e.module_id === input.moduleId),
      );
      if (anchored) scopedIds.add(d.id);
    }
  }

  const allDrafts = [...drafts.values()].filter((d) => !scopedIds || scopedIds.has(d.id));
  allDrafts.sort((a, b) => b.evidence.length - a.evidence.length || a.label.localeCompare(b.label));
  const kept = allDrafts.slice(0, MAX_CONCEPTS);
  const keptIds = new Set(kept.map((d) => d.id));

  const edges = new Map<string, GraphEdge>();

  // 5. Prerequisites: directed, straight from lesson_prerequisites.
  for (const p of input.prerequisites) {
    const from = lessonConcept.get(p.prerequisite_lesson_id);
    const to = lessonConcept.get(p.lesson_id);
    if (!from || !to || !keptIds.has(from) || !keptIds.has(to)) continue;
    const fromDraft = drafts.get(from)!;
    const toDraft = drafts.get(to)!;
    addEdge(edges, from, to, "prerequisite", [
      ...fromDraft.evidence.filter((e) => e.kind === "lesson"),
      ...toDraft.evidence.filter((e) => e.kind === "lesson").slice(0, 1),
    ]);
  }

  // 6. Module order: consecutive lessons are connected with the module as evidence.
  for (const course of input.courses) {
    for (const mod of course.modules) {
      const ordered = mod.lessons.map((l) => lessonConcept.get(l.id)).filter(Boolean) as string[];
      for (let i = 0; i < ordered.length - 1; i++) {
        const a = ordered[i]!;
        const b = ordered[i + 1]!;
        if (!keptIds.has(a) || !keptIds.has(b)) continue;
        const lessonA = mod.lessons[i]!;
        const lessonB = mod.lessons[i + 1]!;
        addEdge(edges, a, b, "same_module", [
          { kind: "module", id: mod.id, label: mod.title, detail: course.title, course_id: course.id, module_id: mod.id },
          { kind: "lesson", id: lessonA.id, label: lessonA.title, detail: "", course_id: course.id, module_id: mod.id, lesson_id: lessonA.id },
          { kind: "lesson", id: lessonB.id, label: lessonB.title, detail: "", course_id: course.id, module_id: mod.id, lesson_id: lessonB.id },
        ]);
      }
    }
  }

  // 7. Same answer: key terms that appeared together in one explanation.
  for (const node of input.nodes) {
    const ids = (nodeTerms.get(node.id) ?? []).filter((id) => keptIds.has(id));
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        addEdge(edges, ids[i]!, ids[j]!, "same_answer", [
          { kind: "node", id: node.id, label: node.title, detail: node.title, node_id: node.id },
        ]);
      }
    }
  }

  // 8. Same source: concepts listed for one upload.
  for (const source of input.sources) {
    const ids = (sourceTerms.get(source.id) ?? []).filter((id) => keptIds.has(id));
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        addEdge(edges, ids[i]!, ids[j]!, "same_source", [
          { kind: "source", id: source.id, label: source.title, detail: "", material_id: source.id },
        ]);
      }
    }
  }

  const edgeList = [...edges.values()]
    .filter((e) => keptIds.has(e.from) && keptIds.has(e.to))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MAX_EDGES);

  const concepts: GraphConcept[] = kept.map((d) => ({
    id: d.id,
    label: d.label,
    kind: d.kind,
    weight: d.evidence.length,
    evidence: d.evidence.slice(0, 20),
  }));

  return {
    canvas_id: input.canvas.id,
    canvas_title: input.canvas.title,
    concepts,
    edges: edgeList,
    filters: {
      courses: input.courses.map((c) => ({
        id: c.id,
        title: c.title,
        modules: c.modules.map((m) => ({ id: m.id, title: m.title })),
      })),
    },
    truncated: allDrafts.length > kept.length || edges.size > edgeList.length,
    scope: { course_id: input.courseId ?? null, module_id: input.moduleId ?? null },
  };
}
