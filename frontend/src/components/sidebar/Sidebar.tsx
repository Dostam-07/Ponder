import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { usePrefs } from "../../hooks/usePrefs";
import { Popover } from "../ui/Popover";
import {
  PONDER_ICONS,
  HomeIcon,
  BookIcon,
  GearIcon,
  PlusIcon,
  CloseIcon,
  CheckIcon,
  TrashIcon,
  GraphIcon,
  TrendIcon,
  AtomIcon,
  CompassIcon,
  SearchIcon,
  CardsIcon,
  NoteIcon,
  SunIcon,
  MoonIcon,
  FlameIcon,
  TargetIcon,
  CalendarIcon,
} from "../ui/Icons";

type NavPage = "home" | "canvases" | "review" | "library" | "graph" | "explore" | "progress" | "settings";

interface Props {
  activeCanvasId: string | null;
  /** Open a canvas; when focusNodeId is given, pan/zoom to that node (global search). */
  onOpenCanvas: (id: string, focusNodeId?: string) => void;
  onNewCanvas: () => void;
  onDeleteCanvas: (id: string) => void;
  onNav: (route: NavPage) => void;
  /** Current top-level page - Home gets the obvious active state. */
  activePage?: NavPage;
  /** Mobile: sidebar renders as an overlay when open. */
  mobileOpen?: boolean;
  onMobileClose?: () => void;
}

type NavItem = { page: NavPage; label: string; Icon: (p: { className?: string; "aria-hidden"?: boolean | "true" }) => JSX.Element };

/** Two short groups instead of one seven-item list. */
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: "Workspace",
    items: [
      { page: "home", label: "Home", Icon: HomeIcon },
      { page: "canvases", label: "Canvas", Icon: AtomIcon },
      { page: "library", label: "Library", Icon: BookIcon },
    ],
  },
  {
    label: "Learn",
    items: [
      { page: "review", label: "Spaced review", Icon: CardsIcon },
      { page: "graph", label: "Knowledge graph", Icon: GraphIcon },
      { page: "progress", label: "Progress", Icon: TrendIcon },
      { page: "explore", label: "Explore", Icon: CompassIcon },
    ],
  },
];

export function Sidebar({
  activeCanvasId,
  onOpenCanvas,
  onNewCanvas,
  onDeleteCanvas,
  onNav,
  activePage = "home",
  mobileOpen = false,
  onMobileClose,
}: Props) {
  const qc = useQueryClient();
  const { icon, setIcon, theme, toggleTheme } = usePrefs();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  // ---------- global search across all local canvases ----------
  const [searchQ, setSearchQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedQ(searchQ.trim()), 200);
    return () => window.clearTimeout(t);
  }, [searchQ]);
  const searching = debouncedQ.length > 0;
  const search = useQuery({
    queryKey: ["search", debouncedQ],
    queryFn: () => api.search(debouncedQ),
    enabled: searching,
  });
  const searchHits = search.data?.results ?? [];

  const canvases = useQuery({ queryKey: ["canvases"], queryFn: api.listCanvases });
  const stats = useQuery({ queryKey: ["stats"], queryFn: api.stats, refetchInterval: 30_000 });

  const activeIcon = PONDER_ICONS.find((i) => i.id === icon) ?? PONDER_ICONS[0]!;

  const del = (id: string) => {
    if (!window.confirm("Delete this canvas and all its nodes?")) return;
    onDeleteCanvas(id);
  };

  const saveRename = () => {
    if (renaming && renameValue.trim()) {
      api.renameCanvas(renaming, renameValue.trim()).then(() => {
        qc.invalidateQueries({ queryKey: ["canvases"] });
        setRenaming(null);
      });
    } else {
      setRenaming(null);
    }
  };

  const nav = (page: NavPage) => {
    onNav(page);
    onMobileClose?.();
  };

  const body = (
    <aside
      className={`w-[16rem] shrink-0 h-full bg-ink-950 border-r border-ink-700 flex-col ${
        mobileOpen ? "fixed inset-y-0 left-0 z-40 shadow-2xl flex" : "hidden lg:flex"
      }`}
      aria-label="Ponder navigation"
    >
      {/* Brand */}
      <div className="flex items-center gap-3 px-4 pb-4 pt-5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-ink-700 bg-ink-900">
          <activeIcon.Icon className="w-4.5 h-4.5 shrink-0" aria-hidden="true" />
        </span>
        <div className="flex-1 min-w-0">
          <span className="block text-base font-medium text-ink-100 truncate">Ponder</span>
          <span className="text-xs leading-snug text-ink-500">A little curiosity goes a long way</span>
        </div>
        {mobileOpen && (
          <button className="btn-ghost" title="Close menu" aria-label="Close menu" onClick={onMobileClose}>
            <CloseIcon />
          </button>
        )}
      </div>

      {/* New canvas button */}
      <div className="px-3 pb-3">
        <button className="btn-primary w-full justify-start px-3" onClick={() => { onNewCanvas(); onMobileClose?.(); }}>
          <PlusIcon className="h-4 w-4" /> New exploration
        </button>
      </div>

      {/* Primary nav: two labelled groups, dense rows */}
      <nav className="px-3" aria-label="Primary">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="side-nav-group">{group.label}</p>
            <div className="space-y-0.5">
              {group.items.map(({ page, label, Icon }) => {
                const active = activePage === page;
                const due = page === "review" ? stats.data?.due_count ?? 0 : 0;
                return (
                  <button
                    key={page}
                    className={`side-nav-item ${active ? "is-active" : ""}`}
                    onClick={() => nav(page)}
                    aria-current={active ? "page" : undefined}
                    title={label}
                  >
                    <Icon className={`h-4 w-4 shrink-0 ${active ? "text-spark-400" : "text-ink-500"}`} aria-hidden="true" />
                    <span className="flex-1 text-left">{label}</span>
                    {due > 0 && (
                      <span
                        className="rounded-full bg-spark-500/15 px-2 py-0.5 text-[0.625rem] font-medium tabular-nums text-spark-400"
                        aria-label={`${due} cards due for review`}
                      >
                        {due}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Global search */}
      <div className="px-3 pt-4">
        <div className="relative">
          <SearchIcon className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-500" />
          <input
            value={searchQ}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Search all canvases…"
            aria-label="Search all canvases"
            className="w-full rounded-lg bg-ink-900 border border-ink-700 pl-9 pr-8 py-2 text-sm text-ink-100 placeholder:text-ink-500 focus:outline-none focus:border-spark-400 transition-ui"
          />
          {searchQ && (
            <button
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-500 hover:text-ink-300"
              onClick={() => setSearchQ("")}
              aria-label="Clear search"
            >
              <CloseIcon className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Recent / Search results */}
      <div className="flex items-center justify-between px-3 pt-4 pb-1.5">
        <span className="text-xs font-medium tracking-wide text-ink-500">
          {searching ? `Results for "${debouncedQ}"` : "Recent"}
        </span>
        <button
          className="btn-ghost !p-1"
          title="New canvas"
          aria-label="New canvas"
          onClick={() => { onNewCanvas(); onMobileClose?.(); }}
        >
          <PlusIcon />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 space-y-0.5">
        {searching ? (
          search.isPending ? (
            <p className="text-xs text-ink-500 px-2 py-2">Searching…</p>
          ) : search.isError ? (
            <p className="text-xs text-danger-400 px-2 py-2">Could not search your workspace. Try again.</p>
          ) : searchHits.length === 0 ? (
            <p className="text-xs text-ink-500 px-2 py-2 leading-relaxed">
              No matches for "{debouncedQ}" in your canvases.
            </p>
          ) : (
            searchHits.map((hit) => (
              <button
                key={`${hit.canvas_id}:${hit.node_id}`}
                className="w-full text-left rounded-md px-2 py-2 hover:bg-ink-800 transition-ui"
                onClick={() => {
                  onOpenCanvas(hit.canvas_id, hit.node_id);
                  setSearchQ("");
                  onMobileClose?.();
                }}
              >
                <span className="block text-xs tracking-wide text-spark-400/80">{hit.canvas_title}</span>
                <span className="block text-sm text-ink-100 truncate mt-0.5">{hit.title || hit.question}</span>
                <span className="block text-xs text-ink-500 mt-0.5 line-clamp-2">{hit.snippet}</span>
                <span className="block text-xs text-ink-600 mt-0.5">
                  in {hit.field === "term" ? "key term" : hit.field}
                </span>
              </button>
            ))
          )
        ) : canvases.isLoading ? null : (canvases.data?.length ?? 0) === 0 ? (
          <p className="text-xs text-ink-500 px-2 py-2 leading-relaxed">
            Your explorations will appear here once you start.
          </p>
        ) : (
          canvases.data!.map((c) => (
            <div
              key={c.id}
              className={`group flex min-h-9 items-center rounded-lg px-2.5 py-1.5 cursor-pointer text-sm transition-ui ${
                c.id === activeCanvasId ? "bg-ink-900 text-ink-100" : "text-ink-500 hover:bg-ink-800 hover:text-ink-200"
              }`}
              onClick={() => { onOpenCanvas(c.id); onMobileClose?.(); }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpenCanvas(c.id); onMobileClose?.(); }
              }}
              aria-current={c.id === activeCanvasId ? "page" : undefined}
            >
              {renaming === c.id ? (
                <input
                  autoFocus
                  className="input-bar !py-0.5 !text-xs flex-1"
                  aria-label="Canvas name"
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  onBlur={saveRename}
                  onKeyDown={(e) => e.key === "Enter" && saveRename()}
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <>
                  <span className="flex-1 truncate">{c.title}</span>
                  <button
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 btn-ghost !p-1"
                    title="Rename canvas"
                    aria-label={`Rename canvas ${c.title}`}
                    onClick={(event) => { event.stopPropagation(); setRenameValue(c.title); setRenaming(c.id); }}
                  >
                    <NoteIcon className="w-3 h-3" />
                  </button>
                  <button
                    className="opacity-0 group-hover:opacity-100 focus:opacity-100 btn-ghost !p-1"
                    title="Delete canvas"
                    aria-label={`Delete canvas ${c.title}`}
                    onClick={(e) => { e.stopPropagation(); del(c.id); }}
                  >
                    <TrashIcon className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          ))
        )}
      </div>

      {/* Footer: review entry point when cards are due */}
      <div className="p-3 pt-0">
        {(stats.data?.due_count ?? 0) > 0 ? (
          <button
            className="w-full text-left rounded-lg border border-spark-500/30 bg-spark-500/5 px-3 py-2.5 transition-ui hover:bg-spark-500/10"
            onClick={() => nav("review")}
            title="Open spaced review"
          >
            <p className="text-sm font-medium leading-snug text-ink-100">
              {stats.data!.due_count} idea{stats.data!.due_count === 1 ? "" : "s"} ready for review
            </p>
            <p className="mt-0.5 text-xs text-spark-400">Review now</p>
          </button>
        ) : null}
      </div>

      {/* Streak & Habit Tracker */}
      <div className="border-t border-ink-700 px-3 py-3">
        <div className="space-y-2 rounded-lg bg-ink-900 px-2.5 py-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-spark-500/15">
              <FlameIcon className="h-4 w-4 text-spark-400" aria-hidden="true" />
            </div>
            <p className="flex-1 text-sm font-medium text-ink-100">Learning streak</p>
            <p className="shrink-0 text-xs tabular-nums text-ink-300">
              {stats.data?.streak_count ?? 0} day{stats.data?.streak_count === 1 ? "" : "s"}
            </p>
          </div>
          <div className="flex items-center gap-2.5 border-t border-ink-700/60 pt-2">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-ink-700 bg-ink-800">
              <TargetIcon className="h-4 w-4 text-ink-400" aria-hidden="true" />
            </div>
            <p className="flex-1 text-sm font-medium text-ink-100">Daily goal</p>
            <p className="shrink-0 text-xs text-ink-400">Complete 1 node</p>
          </div>
        </div>
        <div className="mt-2 flex gap-2">
          <button
            className="btn-ghost flex-1 flex items-center justify-center gap-1.5 text-xs"
            onClick={() => nav("review")}
            title="Open spaced review"
          >
            <CalendarIcon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Calendar</span>
          </button>
          <button
            className="btn-ghost flex-1 flex items-center justify-center gap-1.5 text-xs"
            onClick={() => nav("review")}
            title="Open review"
          >
            <TargetIcon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Review</span>
          </button>
        </div>
      </div>

      {/* Settings */}
      <div className="border-t border-ink-700 px-3 pt-2">
        <button
          className={`side-nav-item ${activePage === "settings" ? "is-active" : ""}`}
          onClick={() => nav("settings")}
          aria-current={activePage === "settings" ? "page" : undefined}
        >
          <GearIcon className="h-4 w-4 shrink-0 text-ink-500" aria-hidden="true" />
          <span className="flex-1 text-left">Settings</span>
        </button>
      </div>

      {/* Workspace icon picker + theme toggle */}
      <div className="px-3 pb-4 pt-3 border-t border-ink-700 flex items-center justify-between">
        <Popover
          align="left"
          trigger={({ onClick, ref, ...aria }) => (
            <button ref={ref} onClick={onClick} {...aria} className="btn-ghost flex items-center gap-1.5 text-xs" title="Choose your Ponder icon">
              <activeIcon.Icon className="w-4 h-4" aria-hidden="true" />
              <span className="text-ink-500">Icon</span>
            </button>
          )}
          title="Ponder icon"
          hint="Shown as your workspace mark, remembered on this device."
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
                  className={`relative flex items-center justify-center rounded-lg p-2.5 transition-ui ${
                    selected
                      ? "bg-ink-900 text-spark-400 border border-spark-500/40"
                      : "text-ink-400 hover:bg-ink-800 hover:text-ink-200 border border-transparent"
                  }`}
                >
                  <Icon className="w-5 h-5" />
                  {selected && (
                    <span className="absolute -top-1 -right-1 bg-spark-500 text-ink-950 rounded-full p-0.5">
                      <CheckIcon className="w-2.5 h-2.5" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </Popover>
        <button className="btn-ghost flex items-center gap-1.5 text-xs" onClick={toggleTheme} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`} title="Toggle theme">
          {theme === "dark" ? <SunIcon className="w-4 h-4" /> : <MoonIcon className="w-4 h-4" />}
          <span className="text-ink-500">{theme === "dark" ? "Light" : "Dark"}</span>
        </button>
      </div>
    </aside>
  );

  if (!mobileOpen) return body;

  // Mobile overlay
  return (
    <div className="lg:hidden fixed inset-0 z-40">
      <div className="absolute inset-0 bg-black/50" onClick={onMobileClose} aria-hidden="true" />
      {body}
    </div>
  );
}