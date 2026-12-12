import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AskRequest, LearningStats } from "@canvas-learn/shared";
import { usePrefs } from "../hooks/usePrefs";
import { PONDER_ICONS, SunIcon, MoonIcon, CheckIcon, GearIcon } from "../components/ui/Icons";
import { Popover } from "../components/ui/Popover";
import { GlobalPromptBar } from "../components/canvas/GlobalPromptBar";
import { api } from "../lib/api";
import {
  OrbitIcon,
  DocIcon,
  MoonSpaceIcon,
  BrainIcon,
  ScalesIcon,
  FlaskIcon,
  TargetIcon,
  LinkIcon,
  SourceIcon,
  PenToolIcon,
} from "../components/ui/Icons";

interface Props {
  /** True while the app is creating the first canvas (no canvases loaded yet). */
  creating: boolean;
  /** True while another question is already streaming (one at a time by design). */
  askBusy?: boolean;
  /** Real ask flow: Ponder creates/uses a canvas and streams the answer onto it. */
  onAsk: (req: Omit<AskRequest, "canvas_id">) => void;
  onOpenSettings: () => void;
}

/** Starter prompts - intentionally static; each launches the real ask flow. */
const EXAMPLES = [
  { q: "Why does time slow down near a black hole?", Icon: OrbitIcon },
  { q: "Explain quantum computing like I'm 15", Icon: FlaskIcon },
  { q: "Help me understand the causes of the French Revolution", Icon: DocIcon },
  { q: "What would happen if the Moon disappeared?", Icon: MoonSpaceIcon },
  { q: "Teach me how neural networks actually learn", Icon: BrainIcon },
  { q: "Compare classical and operant conditioning", Icon: ScalesIcon },
] as const;

/** Capability strip - each entry routes to an experience that actually exists. */
const CAPABILITIES = [
  { title: "Think deeper", desc: "Challenge assumptions and explore alternatives.", Icon: TargetIcon, action: "challenge" },
  { title: "Make connections", desc: "See how ideas relate across topics.", Icon: LinkIcon, action: "graph" },
  { title: "Use real sources", desc: "Explore evidence and where it comes from.", Icon: SourceIcon, action: "library" },
  { title: "Turn ideas into action", desc: "Create notes, diagrams, practice, and artifacts.", Icon: PenToolIcon, action: "canvas" },
] as const;

export function HomePage({ creating, askBusy = false, onAsk, onOpenSettings }: Props) {
  const { icon, setIcon, theme, setTheme } = usePrefs();
  const active = PONDER_ICONS.find((i) => i.id === icon) ?? PONDER_ICONS[0]!;
  const composerRef = useRef<HTMLDivElement>(null);
  const canvasesQ = useQuery({ queryKey: ["canvases"], queryFn: api.listCanvases });

  // real numbers only: shown only when they exist
  const stats = useQuery({ queryKey: ["learning-stats"], queryFn: () => api.learningStats(), refetchInterval: 60_000 });
  const recentCanvas = canvasesQ.data?.[0];
  const connections = useQuery({
    queryKey: ["connections", recentCanvas?.id ?? null],
    queryFn: () => api.connections(recentCanvas!.id),
    enabled: !!recentCanvas,
    staleTime: 120_000,
  });
  const s = stats.data as LearningStats | undefined;
  const hasStats = !!s && (s.concepts_explored > 0 || s.cards_count > 0 || s.due_count > 0);

  // Autofocus the composer once
  useEffect(() => {
    const t = window.setTimeout(() => {
      composerRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus({ preventScroll: true });
    }, 50);
    return () => window.clearTimeout(t);
  }, []);

  return (
    <div className="h-full overflow-y-auto home-surface" data-page="home">
      {/* ---------- top-right utility area: pinned while the page scrolls ---------- */}
      <div className="sticky top-0 z-20 flex justify-end -mb-12 pointer-events-none">
        <div className="flex items-center gap-1.5 p-4 pointer-events-auto">
          <div className="flex items-center rounded-full border border-ink-700/60 bg-ink-800/80 backdrop-blur p-0.5">
            {(["light", "dark"] as const).map((t) => {
              const selected = theme === t;
              const Ic = t === "light" ? SunIcon : MoonIcon;
              return (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  aria-pressed={selected}
                  aria-label={`${t} theme`}
                  title={`${t === "light" ? "Light" : "Dark"} theme`}
                  className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                    selected ? "bg-ink-700 text-ink-200" : "text-ink-500 hover:text-ink-300"
                  }`}
                >
                  <Ic className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              );
            })}
          </div>
          <Popover
            align="right"
            placement="bottom"
            trigger={({ onClick, ref, ...aria }) => (
              <button
                ref={ref}
                onClick={onClick}
                {...aria}
                className="w-8 h-8 rounded-full bg-ink-800 border border-ink-700 text-ink-400 flex items-center justify-center hover:bg-ink-750 hover:text-ink-200 transition-colors"
                title="Your Ponder icon"
              >
                <active.Icon className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
            title="Ponder icon"
            hint="Shown across the workspace, remembered on this device."
          >
            <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Ponder icon options">
              {PONDER_ICONS.map(({ id, label, Icon }) => {
                const selected = id === icon;
                return (
                  <button
                    key={id}
                    role="radio"
                    aria-checked={selected}
                    title={label}
                    aria-label={`${label}${selected ? " (selected)" : ""}`}
                    onClick={() => setIcon(id)}
                    className={`relative flex items-center justify-center rounded-lg p-2.5 transition-colors ${
                      selected
                        ? "bg-ink-800 text-amber-400 border border-amber-500/40"
                        : "text-ink-400 hover:bg-ink-800 hover:text-ink-200 border border-transparent"
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    {selected && (
                      <span className="absolute -top-1 -right-1 bg-amber-500 text-ink-950 rounded-full p-0.5">
                        <CheckIcon className="w-2.5 h-2.5" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </Popover>
          <button
            className="btn-ghost !p-2 text-ink-400 hover:text-ink-200"
            onClick={onOpenSettings}
            title="Settings - models, appearance, data"
            aria-label="Settings"
          >
            <GearIcon />
          </button>
        </div>
      </div>

      <div className="min-h-full flex flex-col lg:flex-row">
        {/* ---------- LEFT: Hero content ---------- */}
        <main className="flex-1 flex flex-col lg:px-10 lg:py-16 px-6 py-12">
          {/* Identity mark */}
          <active.Icon className="w-10 h-10 ponder-mark mb-4 text-ink-400" aria-hidden="true" />

          {/* Headline — specific to Ponder's canvas+graph+review loop */}
          <h1 className="max-w-xl text-4xl sm:text-5xl lg:text-6xl font-medium tracking-tight text-ink-100 leading-[1.05] text-left">
            Ask a question. Follow the connections. Make it yours.
          </h1>

          {/* Subhead */}
          <p className="mt-4 max-w-xl text-base sm:text-lg text-ink-400 leading-7 text-left">
            Start with curiosity. Branch into understanding. Build knowledge that stays.
          </p>

          {/* Composer */}
          <div className="w-full max-w-xl mt-10" ref={composerRef}>
            <GlobalPromptBar
              variant="hero"
              placeholder={askBusy ? "Ponder is thinking about your last question…" : "Ask Ponder anything…"}
              disabled={creating || askBusy}
              onAsk={onAsk}
            />
          </div>

          {/* Status line — real data only */}
          {creating ? (
            <p className="text-ink-500 text-sm mt-6" role="status">
              Setting up your first canvas…
            </p>
          ) : askBusy ? (
            <p className="text-ink-500 text-sm mt-6" role="status">
              Answering your previous question — open its canvas in the sidebar to watch it stream.
            </p>
          ) : hasStats && s ? (
            <p className="text-sm text-ink-400 mt-6" aria-label="Your learning progress">
              {s.concepts_explored > 0 && (
                <span>
                  {s.concepts_explored} concept{s.concepts_explored === 1 ? "" : "s"} explored
                </span>
              )}
              {s.cards_count > 0 && (
                <span>
                  {s.concepts_explored > 0 ? " · " : ""}
                  {s.due_count > 0 ? <span className="text-amber-400">{s.due_count} to review</span> : <span>{s.cards_count} knowledge card{s.cards_count === 1 ? "" : "s"}</span>}
                </span>
              )}
              {s.accuracy !== null && (
                <span>
                  {s.concepts_explored > 0 || s.cards_count > 0 ? " · " : ""}
                  {s.accuracy}% practice accuracy
                </span>
              )}
            </p>
          ) : null}
        </main>

        {/* ---------- RIGHT: Visual scene (placeholder for generated notebook image) ---------- */}
        <aside className="hidden lg:block lg:flex-1 lg:max-w-[36rem] lg:mx-10 lg:my-10 relative">
          <div className="hero-scene aspect-[4/3] min-h-[28rem]">
            {/* Placeholder — replace with generated notebook scene */}
            <div className="absolute inset-0 flex items-center justify-center bg-ink-850">
              <div className="text-center px-6">
                <svg className="w-16 h-16 mx-auto mb-4 text-ink-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
                  <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
                  <path d="M8 7h10M8 11h10M8 15h6" />
                </svg>
                <p className="text-sm text-ink-500">Notebook scene — generated image goes here</p>
                <p className="text-xs text-ink-600 mt-1">Replace with: open notebook on desk, morning light, one page with hand-drawn concept map</p>
              </div>
            </div>
          </div>
        </aside>
      </div>

      {/* ---------- Try asking ---------- */}
      <section className="w-full max-w-[90rem] mx-auto px-6 pb-10 lg:px-10" aria-labelledby="try-asking">
        <div className="flex items-baseline justify-between mb-4">
          <h2 id="try-asking" className="text-sm font-medium text-ink-400">
            Try asking
          </h2>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {EXAMPLES.map(({ q, Icon }, i) => (
            <button
              key={q}
              className="example-card group flex items-center gap-3 rounded-xl border border-ink-700 bg-ink-850 px-4 py-3.5 text-left hover:border-amber-500/40 hover:bg-ink-800 transition-ui disabled:opacity-50"
              disabled={creating || askBusy}
              onClick={() =>
                onAsk({ parent_id: null, branch_origin: "thread", question: q, position: { x: 0, y: 0 }, model_speed: "fast", web_search: false })
              }
              title={`Ask: ${q}`}
            >
              <span className="shrink-0 w-8 h-8 rounded-lg bg-ink-800 border border-ink-700 flex items-center justify-center text-ink-400 group-hover:text-amber-400 group-hover:border-amber-500/40 transition-ui">
                <Icon className="w-4 h-4" aria-hidden="true" />
              </span>
              <span className="flex-1 text-sm leading-snug text-ink-200 transition-ui group-hover:text-ink-100">{q}</span>
              <span className="example-arrow shrink-0 text-ink-500 group-hover:text-amber-400 transition-ui" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* ---------- Capability strip ---------- */}
      <section className="w-full max-w-[90rem] mx-auto px-6 pb-8 lg:px-10" aria-label="What Ponder can do">
        <div className="home-hairline mb-6" aria-hidden="true" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {CAPABILITIES.map(({ title, desc, Icon, action }) => (
            <button
              key={title}
              className="group text-left"
              onClick={() => {
                if (action === "graph") window.location.hash = "#/graph";
                else if (action === "library") window.location.hash = "#/library";
                else if (action === "canvas") {
                  const first = canvasesQ.data?.[0];
                  if (first) window.location.hash = `#/canvas/${first.id}`;
                  else {
                    api.createCanvas().then((c) => { window.location.hash = `#/canvas/${c.id};` }).catch(() => undefined);
                  }
                } else {
                  composerRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
                }
              }}
              title={
                action === "graph"
                  ? "Open your knowledge graph"
                  : action === "library"
                    ? "Open your library — saved ideas, cards, sources"
                    : action === "canvas"
                      ? "Open your canvas"
                      : "Type a question and ask Ponder to challenge it"
              }
            >
              <span className="capability-icon">
                <Icon className="w-4 h-4" aria-hidden="true" />
              </span>
              <span className="block text-sm font-medium text-ink-200 mt-2.5 group-hover:text-ink-100 transition-ui">{title}</span>
              <span className="block text-xs text-ink-500 mt-1 leading-relaxed">{desc}</span>
            </button>
          ))}
        </div>
      </section>

      {/* ---------- Connections: real bridges only ---------- */}
      {connections.data && connections.data.connections.length > 0 && !askBusy && (
        <section className="w-full max-w-[90rem] mx-auto px-6 pb-10 lg:px-10">
          <div className="connections-callout">
            {connections.data.connections.slice(0, 1).map((c) => (
              <div key={c.question}>
                <p className="text-sm text-ink-300 leading-relaxed">
                  <span className="text-amber-400 font-medium">Connection{recentCanvas ? ` in ${recentCanvas.title}` : ""} · </span>
                  {c.b_title ? (
                    <>
                      <span className="text-ink-100">{c.a_title}</span> and <span className="text-ink-100">{c.b_title}</span> share an idea.
                    </>
                  ) : (
                    <span className="text-ink-100">An idea worth pulling on from {c.a_title}.</span>
                  )}{" "}
                  {c.why}
                </p>
                <button
                  className="text-xs text-amber-400 hover:text-amber-300 mt-2 transition-ui"
                  onClick={() =>
                    onAsk({ parent_id: null, branch_origin: "thread", question: c.question, position: { x: 0, y: 0 }, model_speed: "fast", web_search: false })
                  }
                  title="Explore this connection on a new canvas"
                >
                  Explore connection →
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <div className="pb-6" />
    </div>
  );
}