import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { CloseIcon } from "../ui/Icons";
import { useHashRoute } from "../../hooks/useHashRoute";
import { useCanvasStore } from "../../stores/canvasStore";
import { ConceptGraphView } from "../graph/ConceptGraphView";

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * Concept graph panel (P1.4): the same workspace-derived graph as the full page,
 * with course/module filters and the evidence rows behind every concept.
 */
export function KnowledgeGraphPanel({ open, onClose }: Props) {
  const [, navigate] = useHashRoute();
  const canvasId = useCanvasStore((s) => s.canvasId);
  const [courseId, setCourseId] = useState<string | null>(null);
  const [moduleId, setModuleId] = useState<string | null>(null);
  const graph = useQuery({
    queryKey: ["knowledge-graph", canvasId, courseId, moduleId],
    queryFn: () => api.conceptGraph(canvasId!, { courseId, moduleId }),
    enabled: open && !!canvasId,
    staleTime: 60_000,
  });

  if (!open) return null;

  const data = graph.data;
  const empty = !data || data.concepts.length === 0;

  return (
    <div className="fixed inset-0 z-50" role="dialog" aria-modal="true" aria-label="Concept graph">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <aside className="popover-surface absolute right-0 top-0 flex h-full w-full max-w-xl animate-slide-in flex-col overflow-hidden p-5">
        <div className="mb-1 flex items-start justify-between gap-3">
          <h2 className="text-body-sm font-medium text-fog-100">Concept graph</h2>
          <button className="btn-ghost" onClick={onClose} aria-label="Close concept graph" title="Close">
            <CloseIcon />
          </button>
        </div>
        <p className="mb-3 text-caption text-fog-400">
          Every dot is a concept with a row behind it: a lesson objective, a source concept or an answer key term.
        </p>

        {graph.isLoading ? (
          <p className="status-text">Mapping your concepts...</p>
        ) : empty ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <p className="text-body-sm text-fog-200">
              {courseId || moduleId ? "No concepts in this part of the course yet." : "Your ideas will connect here as you explore."}
            </p>
            <p className="mt-1.5 max-w-xs text-caption text-fog-400">
              {courseId || moduleId
                ? "Clear the filter, or approve a course plan to add lesson concepts."
                : "Approve a course plan, add a source, or finish an answer and its concepts will land here."}
            </p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <ConceptGraphView
              data={data}
              variant="panel"
              courseId={courseId}
              moduleId={moduleId}
              onFilter={(next) => {
                setCourseId(next.courseId);
                setModuleId(next.moduleId);
              }}
              onOpenCanvas={() => {
                onClose();
                navigate({ page: "canvas", canvasId: canvasId! });
              }}
            />
          </div>
        )}
      </aside>
    </div>
  );
}
