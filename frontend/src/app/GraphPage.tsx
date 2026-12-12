import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useHashRoute } from "../hooks/useHashRoute";
import { useActiveWorkspace } from "../hooks/useActiveWorkspace";
import { WorkspaceSelect } from "../components/ui/WorkspaceSelect";
import { GraphIcon } from "../components/ui/Icons";
import { ConceptGraphView } from "../components/graph/ConceptGraphView";

/**
 * Full-page workspace concept graph (P1.4): concepts derived from approved
 * lesson objectives, source concepts and answer key terms, connected only by
 * stored evidence (prerequisites, module order, co-occurrence).
 */
export function GraphPage() {
  const [, navigate] = useHashRoute();
  const { canvases, canvasId, setCanvasId } = useActiveWorkspace();
  const [courseId, setCourseId] = useState<string | null>(null);
  const [moduleId, setModuleId] = useState<string | null>(null);
  const graph = useQuery({
    queryKey: ["knowledge-graph", canvasId, courseId, moduleId],
    queryFn: () => api.conceptGraph(canvasId!, { courseId, moduleId }),
    enabled: !!canvasId,
    staleTime: 60_000,
  });

  const hasFilter = !!courseId || !!moduleId;

  return (
    <div className="workspace-page" data-page="graph">
      <div className="page-container">
        <header className="page-header">
          <div>
            <p className="page-eyebrow">See the bigger picture</p>
            <h1 className="page-title">Concept graph</h1>
            <p className="page-description">
              The concepts in this workspace, connected only where a lesson, source or answer proves the link.
            </p>
          </div>
          <WorkspaceSelect canvases={canvases} value={canvasId} onChange={setCanvasId} label="Workspace shown in the concept graph" />
        </header>
        {graph.isError && <p role="alert" className="settings-notice is-error">Could not load the graph. Refresh to try again.</p>}

        {!canvasId && !graph.isLoading ? (
          <p className="status-text">Create a workspace to start a graph.</p>
        ) : graph.isLoading ? (
          <p className="status-text">Mapping your concepts...</p>
        ) : !graph.data || graph.data.concepts.length === 0 ? (
          <div className="node-card mt-16 flex flex-col items-center px-8 py-16 text-center">
            <GraphIcon className="ponder-mark mark-glow mb-4 h-10 w-10" aria-hidden="true" />
            <p className="text-base font-medium text-fog-200">
              {hasFilter ? "No concepts in this part of the course yet." : "Your ideas will connect here as you explore."}
            </p>
            <p className="mt-1.5 max-w-sm text-caption text-fog-400">
              {hasFilter
                ? "Lessons add concepts when a course plan is approved. Clear the filter to see the rest of the workspace."
                : "Concepts come from approved course plans, uploaded sources and finished answers. Nothing is invented."}
            </p>
            <button
              className="btn-primary mt-5"
              onClick={() => (hasFilter ? (setCourseId(null), setModuleId(null)) : canvasId && navigate({ page: "canvas", canvasId }))}
            >
              {hasFilter ? "Show the whole workspace" : "Open the workspace"}
            </button>
          </div>
        ) : (
          <ConceptGraphView
            data={graph.data}
            variant="page"
            courseId={courseId}
            moduleId={moduleId}
            onFilter={(next) => {
              setCourseId(next.courseId);
              setModuleId(next.moduleId);
            }}
            onOpenCanvas={() => canvasId && navigate({ page: "canvas", canvasId })}
          />
        )}
      </div>
    </div>
  );
}
