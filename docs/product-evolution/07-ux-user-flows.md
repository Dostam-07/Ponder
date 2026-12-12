# 07 — UX, Information Architecture and User Flows

**Principle:** one product, not four feature pages. Ponder keeps its current design language (Tailwind tokens `ink/fog/spark/star`, popover surfaces, page-header pattern, drawer sidebar). No new navigation section is introduced for courses or media — they live **inside the workspace**, as panels beside the canvas, exactly like Sources/Artifacts do today.

---

## 1. Information architecture

### 1.1 Navigation (unchanged)

`Home · Canvas · Library · Spaced review · Knowledge graph · Explore · Settings`

The sidebar's **Canvas** list is the workspace switcher. Every workspace still opens as one canvas conversation.

### 1.2 New surfaces inside a workspace

The canvas header gains one entry: **Course** (icon + label, sits with Path/Map/Board/Graph/Artifacts). It opens a right-side panel with three tabs:

```
┌ Course ──────────────────────────────────────────────┐
│ [ Plan ] [ Lessons ] [ Media ]                       │
│                                                      │
│  Modules ▸ 6 · Lessons ▸ 24 · 38% complete           │
│  ────────────────────────────────────────────────    │
│  Module 2 · Attention in practice                    │
│    ✓ 2.1 Reading slowly            read · 3 min      │
│    ▶ 2.2 Self-attention at work    next              │
│    ○ 2.3 Multi-head intuition      locked            │
│  ────────────────────────────────────────────────    │
│  [ Continue lesson 2.2 ]                             │
└──────────────────────────────────────────────────────┘
```

- **Plan** = the editable curriculum (only before/while generating, and re-openable to revise).
- **Lessons** = the course outline with progress and resume.
- **Media** = podcast/video assets for this course, with job progress.
- **Read a lesson** replaces the panel body with a single-column reader (full-width on mobile).
- The canvas stays behind the panel; closing returns to it. No modal takeover for reading, because the point is to keep the workspace in view.

Library, Review, Graph and Explore gain a **workspace filter** ("This workspace" default, "All workspaces" explicit). This is how the global screens stop leaking while remaining useful.

---

## 2. Core journeys

### J1 — Source → course (plan first)

1. In a workspace, open **Sources → Add source**: drop 1–10 files (PDF/DOCX/PPTX/TXT/MD/EPUB), paste URL, or paste a YouTube link.
2. Extraction runs as a job: each file shows `Extracting 42%`, then `Ready · 187 pages · 1,204 chunks`.
3. Click **Build course**. Sheet asks: *What should you be able to do when this is finished?* (one sentence), level, time per day.
4. The planner returns a **plan**: title, goal, 4–8 modules, lessons with objectives, estimated minutes, prerequisites, and a source count per lesson.
5. Plan editor: reorder (drag), rename, split/merge, delete, add from canvas node, toggle "include prerequisites".
6. **Create course** → job per lesson, with progress per lesson (`2 of 24 ready`). Learner can read lesson 1 while the rest generate.
7. Completion → course card on Home + Canvas list shows `3 of 24 lessons`.

**Failure:** extraction error per file (unsupported type, blocked URL, no captions) with the exact reason and a retry. Plan failure → the sheet keeps inputs and offers retry; nothing is created.

**Empty state:** "No course yet. Turn a source into an ordered path, or keep exploring on the canvas." Two actions: Add source · Build from this conversation (uses completed nodes, the existing path behaviour).

### J2 — Read a lesson

Entry: Course → Lessons → a lesson, or Home → Continue.

Layout (desktop ≥1024): reader occupies the panel (≈560–640 px) beside the canvas; canvas remains pannable. Mobile: full-width reader, back returns to the outline.

Lesson anatomy: title → objective → 3–6 blocks → check-yourself (2–3 items) → mark complete → next.

Blocks: prose, heading, diagram (Mermaid), chart, simulation (existing component), callout, example, source quote.

Interaction: select text → Ask Ponder (workspace-scoped) · source quote expands to page/timestamp · diagram can open full canvas · simulation is draggable inline.

States: loading (skeleton with real block count, not a spinner wall) · partial (`3 of 6 blocks` while generating) · error (block-level retry, never a blank lesson) · complete (progress rail updates, next unlocked, "Listen" / "Watch" buttons appear once media is ready).

### J3 — Listen (podcast)

1. Lesson → **Listen** → if no asset: `Creating episode…` with stage (`Writing script`, `Voicing 8 sections`, `Mixing`), cancel available.
2. Player appears under the lesson header: play/pause, −15/+15, speed (0.8–1.6), chapter list, transcript (follows playback, tap a line to seek), download mp3.
3. Leaving the panel does not stop playback; a compact player docks above the composer while audio plays in this workspace.
4. Switching workspace stops playback (isolation rule, visible as a one-line notice).

States: no asset (CTA) · queued (position) · rendering (progress + cancel) · failed (reason + Retry, previous asset preserved) · ready (player + transcript) · outdated (lesson edited → "Regenerate?" with the old asset still playable).

### J4 — Watch (video)

1. Lesson → **Watch** → choose quality (`Draft 720p` default, `High 1080p`) with an estimated time.
2. Job stages: `Scripting scenes` → `Drawing scene 3 of 7` → `Voicing` → `Rendering` → `Finishing captions`.
3. Player: transport, chapter markers, caption toggle, speed, fullscreen, download MP4/SRT, "Open scene source".
4. Selecting any caption/term pauses playback and opens Ask Ponder with the scene's source chunk pre-attached (P1).
5. Scene → canvas: a scene's visual can be opened as a canvas node for further branching.

States mirror J3; additionally: `scene 4 failed` → retry only that scene; render time and file size shown after completion (honesty about cost/time).

### J5 — Practise, test, remember (workspace-scoped)

- Practice sheet unchanged in interaction; it now writes `canvas_id` and objective tags.
- Exam: free-text answers are graded server-side with feedback (P1); results show per-objective accuracy for **this workspace** and write scoped mastery.
- Review: default filter **This workspace**; "All workspaces" is an explicit toggle persisted per browser. A due card shows its workspace badge so the origin is never ambiguous.
- Recall: unchanged, plus optional spoken mode (P1).

### J6 — Resume

Home shows one **Continue** block: the most recently active course across workspaces with `workspace · lesson · 38%`, plus up to three other in-progress courses. Selecting one navigates into that workspace and opens the lesson. This is a launcher; it does not create a cross-workspace view.

---

## 3. Screen-level requirements

### 3.1 Course panel — Plan tab

| Aspect | Requirement |
|---|---|
| Entry | Canvas header → Course (badge shows course status: draft/generating/active) |
| Layout | Header (title, goal, counts) · module list (collapsible) · footer action bar |
| Interaction | Drag reorder within/between modules; inline rename; per-lesson menu (edit objective, delete, regenerate); "Add lesson"; "Add module"; "Revise plan" (regenerates only on approval) |
| Empty | Explainer + `Build from source` / `Build from this conversation` |
| Loading | Skeleton rows with real counts once known; never invented lesson titles |
| Error | Plan generation failure banner with reason + Retry; existing plan is not destroyed |
| Completion | Read-only plan with a `Add another module` action; "Completed" chip when all lessons done |
| Responsive | Full-screen sheet <768 px; two-column (module rail + detail) ≥1280 px |

### 3.2 Lesson reader

| Aspect | Requirement |
|---|---|
| Entry | Course → lesson row; Home → Continue; deep link `#/canvas/:id/course/:courseId/lesson/:lessonId` |
| Layout | Single column, 62–72 ch measure; sticky mini-header (title, progress, Listen/Watch); footer (Mark complete / Next) |
| Interaction | Text selection → Ask Ponder; block actions (open diagram, reset simulation, copy quote); keyboard: `J/K` prev/next lesson, `Space` play/pause media |
| Empty | Never blank: if generation failed, show objective + retry + "Ask on canvas instead" |
| Loading | Block-level skeleton with shimmer only while streaming; partial lessons are clearly marked |
| Error | Per-block retry; lesson-level `Regenerate`; previous content preserved |
| Completion | Check-yourself must pass (or be attempted) before `Mark complete` enables; progress rail updates; next lesson reveals |
| Responsive | Reader full-width <1024; media player collapses to a docked bar |

### 3.3 Media panel / players

| Aspect | Requirement |
|---|---|
| Entry | Course → Media; lesson header Listen/Watch; docked player persists across panels in the workspace |
| Layout | Asset cards (kind, duration, size, created, status) · player · transcript/chapters |
| Interaction | Play/pause, seek ±15, speed, chapter jump, caption toggle, download, regenerate, delete |
| Empty | "No audio or video yet. Create one from any ready lesson." |
| Loading | Stage text + determinate progress + cancel; estimated remaining time after the first stage |
| Error | Reason, retry, and the previous asset stays available |
| Completion | Ready state with duration and file size; `Download` and `Open source` available |
| Responsive | Video 16:9 fluid; captions ≥16 px on mobile; controls ≥44 px targets |

### 3.4 Workspace filter (Library / Review / Graph / Search)

A single control, same position on each screen: segmented `This workspace` / `All workspaces`, default **This workspace** (persisted per browser). When "All", every row shows a workspace badge and a "Open workspace" action. Search keeps a global default but shows the badge and a scope line ("Searching all 12 workspaces"). This makes the isolation rule visible rather than hidden.

### 3.5 Agent confirmation sheet (P1)

Right-side sheet: proposed actions list (`Create 4 lessons`, `Render podcast for Module 2`), each expandable to the exact input; primary `Run 2 actions`, secondary `Edit`; footer note "Runs in this workspace only". After execution: an activity log entry with `Undo` for 10 minutes.

---

## 4. Interaction and design constraints

1. **No new global chrome.** One header entry, one docked player, one filter control. No new sidebar items.
2. **Tokens only.** Colour/spacing/radius/duration come from the existing Tailwind theme; no literals in components.
3. **No gamification additions.** No XP bars, confetti, badges or leaderboards in these flows. Progress is information, not reward.
4. **Honest states.** Every generated block, asset and job exposes its real state; no placeholder media, no invented lessons, no fake counts.
5. **Motion budget.** Panel slide 180–220 ms, progress bar linear, no parallax or scroll-jacking; honour `prefers-reduced-motion`.
6. **Keyboard and focus.** Panel is a dialog-like region with focus trap and `Esc` to close; players expose space/arrow controls; plan drag-reorder has keyboard alternatives (move up/down).
7. **Copy tone.** Sentence case, second person, no exclamation marks, no emoji. "This workspace" is the canonical term; "canvas" stays the visual surface.
8. **Isolation is explained once, where it matters:** when switching workspace with media playing, and when toggling "All workspaces", with a single sentence — never a modal lecture.

---

## 5. What is deliberately not designed

- A dedicated "Courses" page or dashboard.
- A separate "create" wizard with its own navigation.
- Public/shared course browsing.
- A mobile app shell.
- Onboarding carousel; the empty states carry the explanation.
