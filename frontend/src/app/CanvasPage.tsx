import { useCallback, useEffect, useMemo, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import type { Edge } from "@xyflow/react";
import type { AskRequest, NodeEntity } from "@canvas-learn/shared";
import { conceptExplainQuestion, conceptVisualizeQuestion, findConceptNode } from "../lib/concepts";
import { CanvasStage } from "../components/canvas/CanvasStage";
import { CanvasProvider } from "../components/canvas/CanvasContext";
import { GlobalPromptBar } from "../components/canvas/GlobalPromptBar";
import { CanvasHeader } from "../components/canvas/CanvasHeader";
import { PathPanel } from "../components/learning/PathPanel";
import { ProfilePopover } from "../components/learning/ProfilePopover";
import { ThinkingMapPanel } from "../components/thinking/ThinkingMapPanel";
import { EvidenceBoard } from "../components/thinking/EvidenceBoard";
import { KnowledgeGraphPanel } from "../components/thinking/KnowledgeGraphPanel";
import { SourcesPanel } from "../components/thinking/SourcesPanel";
import { ArtifactsPanel } from "../components/thinking/ArtifactsPanel";
import { MediaPanel } from "../components/media/MediaPanel";
import { CoursePanel } from "../components/courses/CoursePanel";
import { PodcastPanel } from "../components/media/PodcastPanel";
import {
  BookIcon,
  PlayIcon,
  SpeakerIcon,
  SourceIcon,
  PracticeIcon,
  GridIcon,
  ListIcon,
  NoteIcon,
  RouteIcon,
  MoreIcon,
  RefreshIcon,
} from "../components/ui/Icons";
import { ExamSheet } from "../components/practice/ExamSheet";
import { PracticeSheet } from "../components/practice/PracticeSheet";
import { useHashRoute } from "../hooks/useHashRoute";
import { useSpeechStore } from "../hooks/useSpeech";
import { usePrefs } from "../hooks/usePrefs";
import { useCanvasStore } from "../stores/canvasStore";
import { api } from "../lib/api";

interface Props {
  canvasId: string;
  onAsk: (req: Omit<AskRequest, "canvas_id">) => void;
  askBusy: boolean;
  onSummarize: () => void;
  /** Refetch the graph into the store (used after path sections create nodes server-side). */
  onGraphChanged?: () => void;
}

export function CanvasPage({ canvasId, onAsk, askBusy, onSummarize, onGraphChanged }: Props) {
  const [pathOpen, setPathOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const [examOpen, setExamOpen] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(false);
  const [coursesOpen, setCoursesOpen] = useState(false);
  const [podcastOpen, setPodcastOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [, navigate] = useHashRoute();
  const canvasTitle = useCanvasStore((s) => s.canvasTitle);
  const requestFocus = useCanvasStore((s) => s.requestFocus);
  const nodes = useCanvasStore((s) => s.nodes);
  // Concept chips (roadmap 3): practice sheet opened for a concept's node, and the
  // concept we're waiting for an explain-answer to complete before practice unlocks.
  const [conceptPractice, setConceptPractice] = useState<{ nodeId: string; title: string } | null>(null);
  const [pendingPractice, setPendingPractice] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(null), 4500);
  }, []);

  const allNodes = useMemo(() => Object.values(nodes), [nodes]);

  // Audio recap (roadmap 5): generate a short spoken summary of this canvas, then read it aloud.
  const speech = useSpeechStore();
  const { audio } = usePrefs();
  const [recapBusy, setRecapBusy] = useState(false);
  const recapSpeaking = speech.supported && speech.state !== "idle" && speech.activeId === `recap:${canvasId}`;
  const playRecap = useCallback(async () => {
    if (!speech.supported) {
      showToast("Audio isn't supported in this browser");
      return;
    }
    if (recapSpeaking) {
      // currently speaking the recap → toggle pause/resume
      speech.toggle({ id: `recap:${canvasId}`, text: "", volume: audio.volume, rate: audio.rate });
      return;
    }
    setRecapBusy(true);
    showToast("Writing your recap…");
    try {
      const { text } = await api.recap(canvasId);
      speech.speak({ id: `recap:${canvasId}`, text, volume: audio.voiceResponses ? audio.volume : 0, rate: audio.rate });
      showToast("Playing your recap");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Couldn't make a recap");
    } finally {
      setRecapBusy(false);
    }
  }, [canvasId, speech, audio, recapSpeaking, showToast]);


  // New canvas → drop any in-flight concept-practice wait (the store resets too).
  useEffect(() => {
    setConceptPractice(null);
    setPendingPractice(null);
  }, [canvasId]);

  // When a concept explain-answer lands (status complete), open practice for it.
  useEffect(() => {
    if (!pendingPractice) return;
    const match = findConceptNode(allNodes, pendingPractice);
    if (match) {
      setConceptPractice({ nodeId: match.id, title: pendingPractice });
      setPendingPractice(null);
    }
  }, [allNodes, pendingPractice]);

  /** Ask a grounded, source-bound question as a new thread on THIS canvas. */
  const askConcept = useCallback(
    (question: string, materialId: string, visualRequested = false) => {
      onAsk({
        parent_id: null,
        branch_origin: "thread",
        question,
        position: { x: 0, y: 0 },
        model_speed: "fast",
        web_search: false,
        material_id: materialId,
        ...(visualRequested ? { visual_requested: true } : {}),
      });
    },
    [onAsk],
  );

  /** Concept-chip actions - every one creates or targets a REAL canvas node. */
  const conceptActions = useMemo(
    () => ({
      explain: (concept: string, materialId: string, materialTitle: string) => {
        setSourcesOpen(false);
        askConcept(conceptExplainQuestion(concept, materialTitle), materialId);
      },
      visualize: (concept: string, materialId: string, materialTitle: string) => {
        setSourcesOpen(false);
        askConcept(conceptVisualizeQuestion(concept, materialTitle), materialId, true);
      },
      practice: (concept: string, materialId: string, materialTitle: string) => {
        const match = findConceptNode(allNodes, concept);
        setSourcesOpen(false);
        if (match) {
          setConceptPractice({ nodeId: match.id, title: concept });
          return;
        }
        // No node about this concept yet: explain it first, practice unlocks on completion.
        setPendingPractice(concept);
        showToast(`Explaining “${concept}” - practice unlocks when the answer lands`);
        askConcept(conceptExplainQuestion(concept, materialTitle), materialId);
      },
    }),
    [allNodes, askConcept, showToast],
  );

  const ctx = useMemo(
    () => ({
      openPath: () => setPathOpen(true),
      openMap: () => setMapOpen(true),
      toast: showToast,
      askBusy,
    }),
    [showToast, askBusy],
  );

  return (
    <CanvasProvider value={ctx}>
      <div className="w-full h-full" data-canvas={canvasId}>
        <ReactFlowProvider>
          <CanvasStage onAsk={onAsk} />
          <GlobalPromptBar onAsk={onAsk} disabled={askBusy} />
          {/* contextual header: real canvas title (editable) + Personalize (spec §3-4) */}
          <CanvasHeader onOpenPersonalize={() => setProfileOpen(true)} personalizeOpen={profileOpen} />
          {/* Canvas-level learning controls — four primary, no More dropdown */}
          <div className="absolute left-4 top-4 z-10 lg:left-6 lg:top-6 flex flex-wrap items-center gap-2">
            <button
              className="canvas-tool-btn"
              onClick={onSummarize}
              disabled={askBusy}
              title="Generate a session-review node from every completed node on this canvas"
            >
              <RefreshIcon className="h-3.5 w-3.5" aria-hidden="true" /> Summarize
            </button>
            <button
              className="canvas-tool-btn"
              onClick={() => setSourcesOpen(true)}
              title="Source Explorer: your sources and the provenance of every answer"
            >
              <SourceIcon className="h-3.5 w-3.5" aria-hidden="true" /> Sources
            </button>
            <button
              className="canvas-tool-btn"
              onClick={() => setCoursesOpen(true)}
              title="Courses: draft a plan from this workspace and read its lessons"
            >
              <BookIcon className="h-3.5 w-3.5" aria-hidden="true" /> Courses
            </button>
            <button
              className="canvas-tool-btn"
              onClick={() => setExamOpen(true)}
              title="Test me: an exam from what you have explored"
            >
              <PracticeIcon className="h-3.5 w-3.5" aria-hidden="true" /> Test me
            </button>
            <button
              className="canvas-tool-btn"
              onClick={() => setMapOpen(true)}
              title="Thinking map: facets worth examining"
            >
              <GridIcon className="h-3.5 w-3.5" aria-hidden="true" /> Map
            </button>
            <button
              className="canvas-tool-btn"
              onClick={() => setBoardOpen(true)}
              title="Evidence board: claims, sources, counterarguments"
            >
              <ListIcon className="h-3.5 w-3.5" aria-hidden="true" /> Evidence
            </button>
            <button
              className="canvas-tool-btn"
              onClick={() => setArtifactsOpen(true)}
              title="Study artifacts: guides, briefs, flashcard decks"
            >
              <NoteIcon className="h-3.5 w-3.5" aria-hidden="true" /> Artifacts
            </button>
            <button
              className="canvas-tool-btn"
              onClick={() => void playRecap()}
              disabled={!speech.supported || !audio.voiceResponses}
              title={recapBusy ? "Recapping…" : recapSpeaking ? "Stop recap" : "Spoken recap: hear what you learned"}
            >
              <SpeakerIcon className="h-3.5 w-3.5" aria-hidden="true" /> {recapBusy ? "Recapping…" : recapSpeaking ? "Stop" : "Recap"}
            </button>
          </div>
          {toast && (
            <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-40 popover-surface px-4 py-2 text-sm text-ink-100" role="status">
              {toast}
            </div>
          )}
        </ReactFlowProvider>
      </div>
      <PathPanel
        open={pathOpen}
        onClose={() => setPathOpen(false)}
        onNodeAdded={() => {
          onGraphChanged?.();
          showToast("Section added to the canvas");
        }}
      />
      <ThinkingMapPanel
        open={mapOpen}
        onClose={() => setMapOpen(false)}
        onNodeAdded={() => onGraphChanged?.()}
      />
      <EvidenceBoard open={boardOpen} onClose={() => setBoardOpen(false)} />
      <SourcesPanel
        open={sourcesOpen}
        onClose={() => setSourcesOpen(false)}
        canvasId={canvasId}
        canvasTitle={canvasTitle}
        onOpenNode={requestFocus}
        concepts={conceptActions}
      />
      {conceptPractice && (
        <PracticeSheet nodeId={conceptPractice.nodeId} title={conceptPractice.title} onClose={() => setConceptPractice(null)} />
      )}
      <ArtifactsPanel open={artifactsOpen} onClose={() => setArtifactsOpen(false)} canvasId={canvasId} canvasTitle={canvasTitle} />
      <KnowledgeGraphPanel open={graphOpen} onClose={() => setGraphOpen(false)} />
      <CoursePanel
        open={coursesOpen}
        onClose={() => setCoursesOpen(false)}
        canvasId={canvasId}
        onAsk={(payload) => {
          onAsk({
            parent_id: payload.parent_id,
            branch_origin: "followup_box",
            question: payload.question,
            position: { x: 0, y: 0 },
            model_speed: "fast",
            web_search: false,
            context_text: payload.context_text,
          });
          showToast("Asked on the canvas - your answer appears there");
        }}
      />
      <PodcastPanel
        open={podcastOpen}
        onClose={() => setPodcastOpen(false)}
        canvasId={canvasId}
        onAsk={(payload) => {
          onAsk({
            parent_id: payload.parent_id,
            branch_origin: "followup_box",
            question: payload.question,
            position: { x: 0, y: 0 },
            model_speed: "fast",
            web_search: false,
            context_text: payload.context_text,
          });
          showToast("Asked on the canvas - your answer appears there");
        }}
      />
      <MediaPanel
        open={mediaOpen}
        onClose={() => setMediaOpen(false)}
        canvasId={canvasId}
        onAsk={(payload) => {
          // In-video questioning: the question becomes a real node in THIS
          // workspace, grounded in the passage the scene was built from.
          onAsk({
            parent_id: payload.parent_id,
            branch_origin: "followup_box",
            question: payload.question,
            position: { x: 0, y: 0 },
            model_speed: "fast",
            web_search: false,
            context_text: payload.context_text,
          });
          showToast("Asked on the canvas - your answer appears there");
        }}
      />
      {examOpen && <ExamSheet onClose={() => setExamOpen(false)} />}
      <ProfilePopover open={profileOpen} onClose={() => setProfileOpen(false)} />
    </CanvasProvider>
  );
}

/** Concept links (spec §6) rendered as soft dotted edges, visually distinct from hierarchy edges. */
export function linkEdges(links: { id: string; source: string; target: string; label: string }[]): Edge[] {
  return links.map((l) => ({
    id: `link-${l.id}`,
    source: l.source,
    sourceHandle: "b",
    target: l.target,
    targetHandle: "t",
    label: l.label || undefined,
    className: "concept-link",
    style: { strokeDasharray: "2 4", strokeWidth: 1.2, stroke: "rgb(var(--c-amber-400) / 0.6)" },
    zIndex: 0,
  }));
}
