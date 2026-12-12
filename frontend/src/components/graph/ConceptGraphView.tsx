import { useMemo, useState } from "react";
import type { ConceptGraph, ConceptKind, GraphConcept, GraphEdge } from "@canvas-learn/shared";

const KIND_LABEL: Record<ConceptKind, string> = {
  objective: "Lesson objective",
  source_concept: "From a source",
  key_term: "From an answer",
};

const EDGE_LABEL: Record<GraphEdge["kind"], string> = {
  prerequisite: "Required before",
  same_module: "Same module",
  same_answer: "Together in one answer",
  same_source: "Together in one source",
};

interface Props {
  data: ConceptGraph;
  variant: "page" | "panel";
  courseId: string | null;
  moduleId: string | null;
  onFilter: (next: { courseId: string | null; moduleId: string | null }) => void;
  onOpenCanvas: () => void;
}

/**
 * Workspace concept graph view (P1.4). Shared by the full page and the canvas
 * panel so both surfaces read the same derived data and the same evidence.
 * Every concept and edge is clickable into the rows that produced it.
 */
export function ConceptGraphView({ data, variant, courseId, moduleId, onFilter, onOpenCanvas }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const page = variant === "page";
  const W = page ? 900 : 520;
  const H = page ? 560 : 430;

  const layout = useMemo(() => {
    const concepts = [...data.concepts].sort((a, b) => b.weight - a.weight);
    const positions = new Map<string, { x: number; y: number }>();
    const cx = W / 2;
    const cy = H / 2;
    const perRing = page ? 8 : 6;
    concepts.forEach((c, i) => {
      if (i === 0) {
        positions.set(c.id, { x: cx, y: cy });
        return;
      }
      const ring = Math.ceil(i / perRing);
      const idxInRing = (i - 1) % perRing;
      const firstOfRing = (ring - 1) * perRing + 1;
      const inThisRing = Math.min(perRing, concepts.length - firstOfRing + 1);
      const radius = (page ? 130 : 104) * ring;
      const angle = (idxInRing / Math.max(inThisRing, 1)) * Math.PI * 2 + ring * 0.35;
      positions.set(c.id, { x: cx + Math.cos(angle) * radius, y: cy + Math.sin(angle) * radius * 0.72 });
    });
    return {
      concepts,
      positions,
      edges: data.edges.filter((e) => positions.has(e.from) && positions.has(e.to)),
    };
  }, [data, page, W, H]);

  const selectedConcept = layout.concepts.find((c) => c.id === selected) ?? null;
  const selectedEdges = selected ? layout.edges.filter((e) => e.from === selected || e.to === selected) : [];
  const byId = new Map(layout.concepts.map((c) => [c.id, c]));
  const activeCourse = data.filters.courses.find((c) => c.id === courseId) ?? null;

  const openTarget = (c: GraphConcept) => {
    const node = c.evidence.find((e) => e.kind === "node" && e.node_id);
    const lesson = c.evidence.find((e) => e.kind === "lesson" && e.lesson_id);
    if (node || lesson) onOpenCanvas();
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Filters: the graph is always one workspace, optionally one course/module. */}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-micro text-fog-400">
          Course
          <select
            className="input-bar !py-1.5 text-caption"
            value={courseId ?? ""}
            onChange={(e) => onFilter({ courseId: e.target.value || null, moduleId: null })}
            aria-label="Filter concepts by course"
          >
            <option value="">All courses</option>
            {data.filters.courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-micro text-fog-400">
          Module
          <select
            className="input-bar !py-2 text-caption"
            value={moduleId ?? ""}
            onChange={(e) => onFilter({ courseId, moduleId: e.target.value || null })}
            aria-label="Filter concepts by module"
            disabled={!activeCourse}
          >
            <option value="">All modules</option>
            {(activeCourse?.modules ?? []).map((m) => (
              <option key={m.id} value={m.id}>
                {m.title}
              </option>
            ))}
          </select>
        </label>
        {(courseId || moduleId) && (
          <button className="text-caption text-fog-400 hover:text-fog-100 underline underline-offset-2" onClick={() => onFilter({ courseId: null, moduleId: null })}>
            Clear filter
          </button>
        )}
        <p className="ml-auto text-micro text-fog-500">
          {data.concepts.length} concepts · {data.edges.length} connections
          {data.truncated ? " · showing the strongest" : ""}
        </p>
      </div>

      <div
        className={`relative overflow-hidden rounded-2xl border border-ink-700/60 bg-ink-900/40 ${page ? "" : "flex-1"}`}
        role="group"
        aria-label={`Concept graph: ${data.concepts.length} concepts and ${data.edges.length} connections`}
      >
        <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" aria-hidden="true">
          {layout.edges.map((e, i) => {
            const a = layout.positions.get(e.from)!;
            const b = layout.positions.get(e.to)!;
            const strong = e.kind === "prerequisite";
            return (
              <line
                key={i}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={strong ? "rgb(var(--c-amber-400))" : "rgb(var(--c-ink-300))"}
                strokeWidth={strong ? 1.8 : 1.4}
                opacity={strong ? 0.6 : 0.45}
                strokeDasharray={e.kind === "same_answer" ? "1 4" : e.kind === "same_source" ? "4 4" : undefined}
              >
                <title>{`${EDGE_LABEL[e.kind]}: ${byId.get(e.from)?.label} and ${byId.get(e.to)?.label} (${e.weight} evidence row${e.weight === 1 ? "" : "s"})`}</title>
              </line>
            );
          })}
        </svg>
        {layout.concepts.map((c) => {
          const pos = layout.positions.get(c.id)!;
          const r = (page ? 9 : 8) + Math.min(c.weight, 6) * 2.2;
          const isSelected = selected === c.id;
          return (
            <button
              key={c.id}
              className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform hover:scale-110 focus:scale-110"
              style={{ left: `${(pos.x / W) * 100}%`, top: `${(pos.y / H) * 100}%`, width: r * 2, height: r * 2 }}
              onClick={() => setSelected(isSelected ? null : c.id)}
              aria-label={`${c.label}, ${KIND_LABEL[c.kind]}, ${c.weight} evidence row${c.weight === 1 ? "" : "s"}. ${isSelected ? "Deselect" : "Show evidence"}`}
              aria-pressed={isSelected}
              title={c.label}
            >
              <span
                className={`absolute inset-0 rounded-full ring-offset-2 ring-offset-ink-900 transition-colors ${
                  isSelected ? "bg-spark-500 ring-2 ring-spark-400" : "bg-spark-500/40 hover:bg-spark-500/60"
                }`}
                aria-hidden="true"
              />
            </button>
          );
        })}
        {layout.concepts.slice(0, page ? 10 : 8).map((c) => {
          const pos = layout.positions.get(c.id)!;
          const r = (page ? 9 : 8) + Math.min(c.weight, 6) * 2.2;
          return (
            <span
              key={`label-${c.id}`}
              className="pointer-events-none absolute -translate-x-1/2 whitespace-nowrap rounded bg-ink-900/75 px-1 text-micro text-fog-200"
              style={{ left: `${(pos.x / W) * 100}%`, top: `${((pos.y + r + 5) / H) * 100}%` }}
              aria-hidden="true"
            >
              {c.label.length > 26 ? `${c.label.slice(0, 24)}...` : c.label}
            </span>
          );
        })}
      </div>

      {/* Evidence for the selected concept, and the connections it participates in. */}
      <div className={page ? "min-h-[7rem]" : "max-h-56 overflow-y-auto"}>
        {selectedConcept ? (
          <div className="node-card p-3.5">
            <p className="text-body-sm font-semibold text-fog-100">{selectedConcept.label}</p>
            <p className="mt-0.5 text-micro text-fog-400">
              {KIND_LABEL[selectedConcept.kind]} · {selectedConcept.weight} evidence row{selectedConcept.weight === 1 ? "" : "s"}
            </p>
            <ul className="mt-2 space-y-1.5">
              {selectedConcept.evidence.slice(0, 4).map((e, i) => (
                <li key={i} className="text-caption text-fog-300">
                  <span className="mr-1.5 rounded bg-ink-800 px-1.5 py-0.5 text-micro uppercase tracking-wide text-fog-400">{e.kind}</span>
                  <span className="font-medium text-fog-200">{e.label}</span>
                  {e.detail && e.detail !== e.label && <span className="text-fog-400"> · {e.detail.slice(0, 120)}</span>}
                </li>
              ))}
            </ul>
            {selectedEdges.length > 0 && (
              <div className="mt-2 border-t border-ink-700 pt-2">
                <p className="text-micro font-semibold uppercase tracking-[0.08em] text-fog-400">Connections</p>
                <ul className="mt-1 space-y-1">
                  {selectedEdges.slice(0, 4).map((e, i) => {
                    const otherId = e.from === selectedConcept.id ? e.to : e.from;
                    const evidence = e.evidence[0];
                    return (
                      <li key={i} className="text-caption text-fog-300">
                        <span className="text-fog-400">{EDGE_LABEL[e.kind]}:</span> {byId.get(otherId)?.label ?? otherId}
                        {evidence && <span className="text-fog-500"> · {evidence.label}</span>}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {(selectedConcept.evidence.some((e) => e.node_id || e.lesson_id)) && (
              <button className="mt-2 text-caption text-spark-400 transition-colors hover:text-spark-300" onClick={() => openTarget(selectedConcept)}>
                Open the workspace where this came from
              </button>
            )}
          </div>
        ) : (
          <p className="px-1 text-caption text-fog-400">Select a concept to see the lessons, sources and answers behind it.</p>
        )}
      </div>
    </div>
  );
}
