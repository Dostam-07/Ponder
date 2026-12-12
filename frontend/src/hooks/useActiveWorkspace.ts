import { useCallback, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CanvasEntity } from "@canvas-learn/shared";
import { api } from "../lib/api";

const STORAGE_KEY = "ponder.workspaceScope";

/**
 * Which workspace the cross-workspace INDEX pages (Library, Review, Graph) are
 * currently showing. Defaults to the most recently updated workspace and is
 * remembered in this browser. It never merges two workspaces: every query built
 * from this id is scoped to exactly one canvas.
 */
export function useActiveWorkspace() {
  const canvasesQuery = useQuery({ queryKey: ["canvases"], queryFn: api.listCanvases });
  const list: CanvasEntity[] = canvasesQuery.data ?? [];
  const [canvasId, setCanvasId] = useState<string | null>(null);

  useEffect(() => {
    if (list.length === 0) {
      if (canvasId !== null) setCanvasId(null);
      return;
    }
    if (canvasId && list.some((c) => c.id === canvasId)) return;
    let saved: string | null = null;
    try {
      saved = localStorage.getItem(STORAGE_KEY);
    } catch {
      // storage unavailable - fall through to the most recent workspace
    }
    const next = saved && list.some((c) => c.id === saved) ? saved : list[0]!.id;
    setCanvasId(next);
  }, [list, canvasId]);

  const choose = useCallback((id: string) => {
    setCanvasId(id);
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // remembering is best-effort
    }
  }, []);

  return {
    canvases: list,
    canvas: list.find((c) => c.id === canvasId) ?? null,
    canvasId,
    setCanvasId: choose,
    isLoading: canvasesQuery.isLoading,
  };
}
