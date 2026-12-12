import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { VisualBlock, ChartSpec, DiagramSpec, IllustrationSpec, ComparisonTableSpec, SimSpec, ImageSpec } from "@canvas-learn/shared";
import { SimulationVisual } from "./SimulationVisual";
import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { cssVar, chartPalette } from "../../lib/cssVar";
import mermaid from "mermaid";
import { ImageOffIcon } from "../ui/Icons";
import { VisualGenerationError } from "./VisualGenerationError";



/** Mermaid theme follows the active app theme; re-initialized when it flips. */
function useMermaidTheme() {
  const isLight = document.documentElement.classList.contains("light");
  const [light, setLight] = useState(isLight);

  useEffect(() => {
    const el = document.documentElement;
    const apply = () => setLight(el.classList.contains("light"));
    // class toggling is done by usePrefs; watch for it cheaply
    const interval = window.setInterval(apply, 300);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    mermaid.initialize({
      startOnLoad: false,
      theme: light ? "neutral" : "dark",
      themeVariables: {
        // Flowcharts read mainBkg/nodeBorder rather than primaryColor, so every
        // surface the diagram can paint is mapped to a theme token explicitly.
        primaryColor: cssVar("--c-visual-panel"),
        primaryTextColor: cssVar("--c-visual-panel-text"),
        primaryBorderColor: cssVar("--c-visual-border"),
        mainBkg: cssVar("--c-visual-panel"),
        nodeBorder: cssVar("--c-visual-border"),
        secondaryColor: cssVar("--c-ink-800"),
        tertiaryColor: cssVar("--c-ink-850"),
        textColor: cssVar("--c-visual-panel-text"),
        lineColor: cssVar("--c-visual-line"),
        edgeLabelBackground: cssVar("--c-ink-900"),
        clusterBkg: cssVar("--c-ink-850"),
        clusterBorder: cssVar("--c-visual-border"),
        fontFamily: "Inter, system-ui, sans-serif",
        fontSize: "0.875rem",
      },
    });
  }, [light]);

  return light;
}

let mermaidCounter = 0;

/** Mermaid SVG renderer with staggered node reveal. */
const MermaidVisual = memo(function MermaidVisual({ spec }: { spec: DiagramSpec }) {
  const id = useMemo(() => `mmd-${++mermaidCounter}`, []);
  const [svg, setSvg] = useState<string>("");
  const [failed, setFailed] = useState(false);
  const [revealed, setRevealed] = useState(999);
  const containerRef = useRef<HTMLDivElement>(null);

  const light = useMermaidTheme();

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    (async () => {
      try {
        const { svg: rendered } = await mermaid.render(id, spec.mermaid);
        if (cancelled) return;
        setSvg(rendered);
        const tmp = document.createElement("div");
        tmp.innerHTML = rendered;
        const nodeGroups = tmp.querySelectorAll("g.node").length;
        setRevealed(1);
        let i = 1;
        timer = window.setInterval(() => {
          i += 1;
          setRevealed(i);
          if (i >= nodeGroups && timer !== undefined) window.clearInterval(timer);
        }, 160);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [spec.mermaid, id, light]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || revealed >= 999) return;
    const groups = el.querySelectorAll("g.node");
    groups.forEach((g, i) => {
      (g as SVGElement).style.opacity = i < revealed ? "1" : "0";
      (g as SVGElement).style.transition = "opacity var(--duration-slow) ease";
    });
  }, [svg, revealed]);

  if (failed) {
    return (
      <div className="border-t border-ink-700 px-3 py-3 flex items-center gap-2 text-ink-400 text-xs">
        <ImageOffIcon className="w-4 h-4 shrink-0" aria-hidden="true" />
        Visual could not be rendered.
      </div>
      );
  }

  return (
    <div
      ref={containerRef}
      className="flex max-h-72 justify-center overflow-auto p-3"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
});

/** Shared recharts tooltip styling per theme. */
function useChartChrome() {
  const isLight = useMermaidThemeLight();
  return {
    contentStyle: {
      background: isLight ? cssVar("--c-ink-900") : cssVar("--c-ink-850"),
      border: `1px solid ${cssVar("--c-visual-border")}`,
      borderRadius: 8,
      color: cssVar("--c-visual-panel-text"),
      fontSize: 12,
    },
    cursorFill: cssVar("--c-visual-panel"),
    tickFill: cssVar("--c-visual-muted"),
    stroke: cssVar("--c-chart-1"),
  };
}

/** Standalone light-theme watcher (no mermaid init side effect). */
function useMermaidThemeLight() {
  const [light, setLight] = useState(document.documentElement.classList.contains("light"));
  useEffect(() => {
    const el = document.documentElement;
    const apply = () => setLight(el.classList.contains("light"));
    apply();
    const interval = window.setInterval(apply, 300);
    return () => window.clearInterval(interval);
  }, []);
  return light;
}

function ChartVisual({ spec }: { spec: ChartSpec }) {
  const chrome = useChartChrome();
  const palette = chartPalette();
  const data = spec.labels.map((label, i) => ({ name: label, value: spec.values[i] ?? 0 }));
  const summary = data.map((d) => `${d.name}: ${d.value}`).join(", ");
  // A legend with values is the accessible equivalent of the drawing: the chart
  // never relies on colour alone to say what each slice or line represents.
  const legend = (
    <ul className="mt-2 space-y-1 px-1" aria-label="Chart values">
      {data.map((d, i) => (
        <li key={d.name} className="flex min-w-0 items-center gap-1.5 text-micro text-ink-300">
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: palette[i % palette.length] }} aria-hidden="true" />
          <span className="truncate">{d.name}</span>
          <span className="ml-auto pl-2 tabular-nums text-ink-400">{d.value}</span>
        </li>
      ))}
    </ul>
  );

  if (spec.chart_type === "donut") {
    return (
      <figure className="px-2 pb-2" role="group" aria-label={`Chart. ${summary}`}>
        <ResponsiveContainer width="100%" height={180}>
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={42} outerRadius={70} paddingAngle={2}>
              {data.map((_, i) => (
                <Cell key={i} fill={palette[i % palette.length]} stroke={chrome.cursorFill} />
              ))}
            </Pie>
            <Tooltip contentStyle={chrome.contentStyle} />
          </PieChart>
        </ResponsiveContainer>
        {legend}
      </figure>
    );
  }
  if (spec.chart_type === "bar") {
    return (
      <figure className="px-2 pb-2" role="group" aria-label={`Bar chart. ${summary}`}>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={data} layout="vertical" margin={{ left: 8, right: 12 }}>
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="name" width={110} tick={{ fill: chrome.tickFill, fontSize: 11 }} />
            <Tooltip cursor={{ fill: chrome.cursorFill }} contentStyle={chrome.contentStyle} />
            <Bar dataKey="value" radius={[0, 4, 4, 0]}>
              {data.map((_, i) => (
                <Cell key={i} fill={palette[i % palette.length]} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </figure>
    );
  }
  return (
    <figure className="px-2 pb-2" role="group" aria-label={`Line chart. ${summary}`}>
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={data} margin={{ left: 8, right: 12 }}>
          <XAxis dataKey="name" tick={{ fill: chrome.tickFill, fontSize: 11 }} />
          <YAxis tick={{ fill: chrome.tickFill, fontSize: 11 }} width={40} />
          <Tooltip contentStyle={chrome.contentStyle} />
          <Line type="monotone" dataKey="value" stroke={chrome.stroke} strokeWidth={2} dot={{ r: 3 }} />
        </LineChart>
      </ResponsiveContainer>
      {legend}
    </figure>
  );
}

function TableVisual({ spec }: { spec: ComparisonTableSpec }) {
  return (
    <div className="overflow-x-auto p-2">
      <table className="w-full text-xs border-collapse">
        <thead>
          <tr>
            {spec.headers.map((h, i) => (
              <th key={i} className="text-left font-medium text-ink-300 border-b border-ink-600 px-2 py-1.5">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spec.rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className="px-2 py-1.5 border-b border-ink-700/60 text-ink-200">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Illustration (product decision: renderer INTENTIONALLY DEFERRED - ADR-005).
 * No placeholder graphics and no nonfunctional controls: the preserved spec data
 * (scene, elements, caption) is shown honestly, so persisted canvases and shared
 * JSON keep their illustration content until a genuinely good renderer lands.
 */
const IllustrationVisual = memo(function IllustrationVisual({ spec }: { spec: IllustrationSpec }) {
  const elements = spec.elements ?? [];
  return (
    <div className="border-t border-ink-700 px-3 py-3">
      <div className="flex items-start gap-2">
        <ImageOffIcon className="w-4 h-4 shrink-0 mt-0.5 text-ink-500" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-xs text-ink-300">
            Illustration - <span className="text-ink-500">the renderer is intentionally deferred until it can look genuinely good</span>
          </p>
          {spec.scene && <p className="text-xs text-ink-400 mt-1">{spec.scene}</p>}
          {elements.length > 0 && (
            <p className="text-micro text-ink-500 mt-1">
              Saved elements: {elements.slice(0, 8).map((el) => el.label || el.icon).join(", ")}
              {elements.length > 8 ? ` +${elements.length - 8} more` : ""}
            </p>
          )}
          {spec.caption && <p className="text-micro text-ink-500 mt-1">{spec.caption}</p>}
        </div>
      </div>
    </div>
  );
});

const ImageVisual = memo(function ImageVisual({ spec }: { spec: ImageSpec }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [spec.data_url]);
  return (
    <figure className="border-t border-ink-700 overflow-hidden">
      {failed ? (
        <p className="px-3 py-3 text-xs text-danger-400">Picture could not be displayed. Click Picture to try again.</p>
      ) : (
        <img
          src={spec.data_url}
          alt={spec.alt}
          onError={() => setFailed(true)}
          className="block h-auto w-full"
        />
      )}
      <figcaption className="px-3 py-1.5 text-micro text-ink-500">AI-generated illustration · {spec.model}</figcaption>
    </figure>
  );
});

/** Status states matching the recorded UI copy (PRD FR13 / §4.2). */
export const VisualRenderer = memo(function VisualRenderer({ visual, error }: { visual: VisualBlock | null; error?: string }) {
  if (!visual) return null;

  if (visual.status === "pending" || visual.status === "generating") {
    return (
      <div className="border-t border-ink-700 px-3 py-3">
        <span className="status-text">
          {visual.status === "pending" ? "Creating a visual..." : "Generating visuals..."}
        </span>
      </div>
    );
  }
  if (visual.status === "failed") {
    if (visual.error) return <VisualGenerationError message={visual.error.message} code={visual.error.code} kind={visual.type === "image" ? "picture" : "diagram"} />;
    return (
      <div className="border-t border-ink-700 px-3 py-2">
        <span className="text-danger-400 text-xs">{error || "Visual generation failed."}</span>
      </div>
    );
  }

  // A `none` block is a valid completed answer, but pending/generating/failed
  // blocks also begin with this type before the model chooses a visual. Check
  // lifecycle status first so the automatic visual slot is never silently blank.
  if (visual.type === "none") return null;

  // ready - but the spec may still be unusable; every branch has a graceful fallback
  try {
    if (visual.type === "cycle_diagram" || visual.type === "flowchart" || visual.type === "timeline") {
      return <MermaidVisual spec={visual.spec as DiagramSpec} />;
    }
    if (visual.type === "chart") return <ChartVisual spec={visual.spec as ChartSpec} />;
    if (visual.type === "comparison_table") return <TableVisual spec={visual.spec as ComparisonTableSpec} />;
    if (visual.type === "image") return <ImageVisual spec={visual.spec as ImageSpec} />;
    if (visual.type === "illustration") return <IllustrationVisual spec={visual.spec as IllustrationSpec} />;
    if (visual.type === "interactive_sim") return <SimulationVisual spec={visual.spec as SimSpec} />;
  } catch {
    return (
      <div className="border-t border-ink-700 px-3 py-2">
        <span className="text-ink-400 text-xs">Visual could not be rendered.</span>
      </div>
    );
  }
  return null;
});
