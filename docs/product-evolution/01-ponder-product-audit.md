# 01 — Ponder Product & Repository Audit

**Audit date:** 2026-12-12
**Repository:** `C:/Users/dosta/Downloads/Ponder`, commit `66f04b7`
**Scope:** read-only inspection of frontend, backend, shared schemas, database, tests and runtime. No application source, schema or configuration was modified.
**Build progress since this audit (2026-12-12, same day):** P0.1 (workspace isolation) and P0.2 (job + media foundation) are implemented and tested. See "Build status" at the end of this document. The audit below records the pre-build state and is kept for traceability; items marked FIXED no longer apply.

**Status vocabulary used throughout the pack:**

1. Fully implemented and verified
2. Implemented, needs improvement
3. Partially implemented
4. UI-only / placeholder
5. Not implemented
6. Unable to verify

---

## 1. Verification method (what was actually executed)

| Check | Command | Result |
|---|---|---|
| Backend test suite | `npm run test -w server` | **175 passed / 19 files** (207 / 21 files after the P0 build) |
| Frontend test suite | `npm run test -w frontend` | **131 passed / 11 files** |
| Type safety | `npm run typecheck` | clean (shared + server + frontend) |
| Routes enumerated | `grep` on `server/src/app.ts` | 67 HTTP routes (76 after the P0 build) |
| DB schema | read `server/src/db/schema.ts` + `migrate.ts` | 12 tables, additive migrations |
| Runtime config | `server/src/index.ts` | binds `127.0.0.1`, SQLite file, no auth |

**Environment caveat (real finding):** on this checkout the npm workspace links in `node_modules/@canvas-learn/*` were empty directories, so *every* test file failed to resolve `@canvas-learn/shared` until the links were recreated. A fresh `npm install` fixes it. This is a packaging/reproducibility defect, not a code defect.

**Not verified (explicit unknowns):**

- Visual quality, contrast, responsive behaviour at real viewports, screen-reader behaviour. No browser run was performed.
- Any capability requiring a live LLM, Ollama, OpenRouter key or image credits. All model calls were audited statically and through mocked tests.
- Real long-document behaviour (>9k chars of source material), because grounding truncates text.
- Video/audio rendering: no such subsystem exists, so nothing to run.

---

## 2. Stack and runtime

| Layer | Implementation |
|---|---|
| Frontend | React 18, Vite 6, TypeScript, Tailwind 3, zustand, TanStack Query, `@xyflow/react` (infinite canvas), Mermaid, Recharts |
| Backend | Express 4, TypeScript (tsx), better-sqlite3 + Drizzle ORM, zod, ts-fsrs |
| Shared contracts | `packages/shared` — zod schemas for Node, Learning, Visual, API events |
| Storage | single SQLite file (`server/data/app.db`), WAL; local snapshots in `server/backups` |
| AI | `ModelRouter` → OpenRouter (free text models, image API) + Ollama (local); no other provider |
| Deployment | local dev (`npm run dev`), Docker Compose (server + frontend), no cloud, no accounts |
| Auth | none. Single trusted local user; API bound to loopback |

**Architectural shape:** monolith + workspace-per-canvas aggregate. The canvas (`canvases` row) is today's workspace: it owns nodes, links, path, map, artifacts, cards, materials (partially), profile and viewport.

---

## 3. Data model (verified, `schema.ts`)

| Table | Ownership | Notes |
|---|---|---|
| `canvases` | root | id, title, timestamps. **This is the workspace.** |
| `nodes` | `canvas_id` FK, cascade | full turn record: question, answer, terms, follow-ups, sections, gaps, provenance, visual JSON, note, importance, FSRS state, material link |
| `app_state` | global key/value | settings, OpenRouter prefs, model prefs, **per-canvas profile** (`profile:<canvasId>`), Evidence Board is *not* here |
| `library_items` | `canvas_id` (no FK) | saved explanations |
| `learning_paths` | `canvas_id` FK, cascade | one per canvas (regeneration deletes the previous); sections JSON |
| `practice_attempts` | nullable `canvas_id`/`node_id` (no FK) | exercise + response + grade |
| `knowledge_cards` | nullable `canvas_id` (no FK) | FSRS-scheduled concept cards |
| `source_materials` | nullable `canvas_id` | **null = "global" and is included by every canvas's source list** |
| `concept_links` | `canvas_id` FK | user/AI concept edges between nodes |
| `artifacts` | `canvas_id` FK, cascade | study guide / brief / timeline / flashcard deck |
| `concept_mastery` | **no workspace column; `concept` is the PK** | FSRS state merged across all canvases |
| `thinking_maps` | `canvas_id` FK, cascade | one per canvas; branches JSON |

No FKs on `node_id`/`canvas_id` in cards, attempts or library items; no `media`/`jobs`/`chunks`/`courses` tables.

---

## 4. Workspace model and isolation — the critical audit

### 4.1 What is genuinely isolated (verified)

- **Conversations and context.** `POST /api/nodes/ask` resolves an ancestor chain *by `parent_id`* only, and the UI only ever has the current canvas's nodes (`loadGraph` replaces the store). Cross-canvas conversation tests pass (`server/tests/canvasRouting.test.ts`: two questions → two canvases; follow-ups stay; switching canvases restores each conversation).
- **Graph loading.** `GET /api/canvases/:id/graph` returns nodes/links/path/map for one canvas only.
- **Artifacts**, **thinking maps**, **concept links**, **learning paths**, **node visuals**, **notes**, **per-canvas profile**, **per-canvas viewport** (client memory).
- **Deletion** cascades from canvas → nodes/links/path/map/artifacts.
- **Home vs in-canvas routing**: a Home question always creates a new canvas; it never appends to the previously open one (`askRouting.ts` + tests).

### 4.2 Verified isolation defects (must be fixed, not "features")

| # | Defect | Evidence | Consequence |
|---|---|---|---|
| I1 | **FIXED** — knowledge graph was global | now requires `canvas_id` and derives only from that canvas | — |
| I2 | **FIXED** — cross-canvas "connections" | now requires `canvas_id`; prompt contains only that workspace | — |
| I3 | **FIXED** — global library/cards/materials | all require `canvas_id`; lists are scoped | — |
| I4 | **FIXED** — shared source materials | `canvas_id` is NOT NULL, migration moved legacy NULL rows to the "Imported sources" workspace, `listForCanvas` is strict, material read/summary/delete require the owning workspace | — |
| I5 | **FIXED** — global FSRS by concept name | `concept_mastery` rebuilt with composite `(canvas_id, concept)` PK | — |
| I6 | **FIXED** — unvalidated `parent_id` | ask/node-create reject a foreign parent, regenerate target or material with 400 | — |
| I7 | **FIXED** — arbitrary ids in practice/exam | attempts resolve the workspace from the node; exams require `canvas_id`; mastery writes are scoped; `safeParse` prevents async throws | — |
| I8 | Whole-workspace search | `?canvas_id=` scopes it; unfiltered remains the explicit user-invoked search | Deliberate, user-initiated |
| I9 | Export is everything | explicit action only; now also carries evidence boards (v3) | Correct by design |
| I10 | **FIXED** — Evidence Board was localStorage-only | now persisted in `app_state` per canvas, exported/imported (v3), with one-time migration from localStorage | — |

**Verdict:** isolation is strong where it matters most (conversation, context, generated answers) and leaky where derived/global surfaces were convenient. Every new capability in the roadmap must carry `canvas_id` end-to-end and be covered by isolation tests (proposal in `06`, tests in `08`).

---

## 5. Feature inventory

### 5.1 Thinking / exploration

| Capability | Status | Evidence / limitation |
|---|---|---|
| Infinite canvas (pan, zoom, drag, edges, auto-frame, LOD + culling, undo/redo 50, per-canvas viewport) | 1 | `CanvasStage.tsx`, `canvasStore.ts`, viewport tests |
| Staged answer pipeline (stream → title/follow-ups/tags → gaps → provenance → sections → summary) | 1 | `pipeline.ts`; SSE events; graceful per-stage failure |
| Thinking modes (explain, research, challenge, compare, apply, create, practice, socratic) + "explain like" | 2 | `prompts.ts`; mode stored on node; socratic escalation by chain depth |
| Click-a-term explanations with passage context | 1 | `termparser.ts`, `InlineExplanation.tsx`, 11 tests |
| Why-chains (depth-aware) | 1 | `whyDirective(chain.length)` |
| Web research | 3 | DuckDuckGo HTML scrape (`webSearch.ts`), 3 snippets, no URLs stored (`SourceRef {title, snippet}`), no fetch of result pages, may be blocked |
| Sources: text / URL / `.txt` `.md` `.html` `.pdf` | 2 | 25 MB cap, naive PDF text extraction, 200k char cap; no DOCX/PPTX/EPUB/YouTube/audio/images/OCR |
| Source summary, key points, concepts | 1 | cached in the material row |
| Provenance (sourced + verbatim quote / context / uncertain) | 1 | badged on card + Source Explorer; non-fatal |
| Source Explorer (materials + audited answers + jump-to-node) | 1 | per canvas |
| Visuals on demand: Mermaid diagram, chart, comparison table, timeline, 7 deterministic simulations, generated picture | 1 | `visual.ts`, `simulations.ts` (numerical tests), OpenRouter image API; failure states preserved |
| "Illustration" scene spec | 4 | schema round-trips, renderer deliberately deferred (ADR-005) |
| Thinking Map | 1 | one per canvas, ≤7 branches, branch → real node |
| Evidence Board | 3 | per-canvas localStorage; claim/for/against/question/conclusion; not exportable |
| Knowledge Graph | 3 | global, derived from node titles only (no concept extraction, no embeddings) |
| Workspace search | 1 | SQL `LIKE`, global by design, jumps + focuses node |
| Canvas history (grid/list, rename, delete, search) | 1 | `CanvasHistoryPage.tsx` |
| Ask Ponder (selection bubble: explain/why/challenge/connect/visualize/practice) | 1 | `AskPonder.tsx` |

### 5.2 Learning / retention

| Capability | Status | Evidence / limitation |
|---|---|---|
| Practice generation (MCQ, fill-blank, order-steps, short answer, scenario) | 1 | `/api/practice/generate`, 5 exercise types, deterministic + AI grading |
| Misconception-aware feedback + reinforce (re-teach + fresh item) | 1 | `/api/practice/reinforce` |
| Weak-concept tracking | 2 | `practiceRepo.weakConcepts` — grouping by AI-supplied concept string, **not** workspace-scoped |
| Active recall / explain-back with FSRS feedback | 1 | `/api/recall` grades strong/partial/weak → node FSRS |
| Exam (generate + score) | 2 | free-text questions are graded client-side as "needs review" — no AI grading in exams; FSRS written to global concept mastery |
| Knowledge cards + FSRS review | 1 | ts-fsrs, due lists, card notes, deck import |
| Per-concept mastery from exams/recall | 3 | global PK, not per workspace, no misconception model |
| Learning analytics | 3 | `stats.ts` = streak/stars/activity + counts; no retention, mastery or curve analytics |
| Learning path | 3 | one outline per canvas, ≤8 sections (schema 12), section → node; **no lesson bodies, no prerequisites, no duration, no difficulty, no completion state, no resume** |
| Personalization profile (goal/level/style/time) | 1 | per canvas, injected into prompts |
| Read-aloud (Web Speech) | 2 | client TTS only; browser-dependent voices; not a stored asset |
| Spoken recap | 2 | server writes spoken prose, browser speaks it; no audio file, no download |
| Voice input | 2 | `webkitSpeechRecognition` (Chrome-centric), no server STT |
| Course concept (as the market means it) | 5 | does not exist |
| Podcast generation (multi-voice, file) | 5 | does not exist |
| Lesson video generation | 5 | does not exist |

### 5.3 Creation / automation

| Capability | Status | Evidence / limitation |
|---|---|---|
| Artifacts: study guide, research brief, timeline, flashcard deck from real Q&A | 1 | strict shape validation, canvas-scoped |
| Session review node | 1 | `/api/canvases/:id/summarize` |
| Flashcard deck → review queue | 1 | idempotent per concept |
| Export / import whole workspace JSON (v2) | 2 | idempotent, skips id collisions; excludes Evidence Boards, viewports, profiles, mastery |
| Local backups (snapshot, validate, restore + safety snapshot, optional schedule) | 1 | `backup.ts`, 8 tests |
| Settings (OpenRouter key write-only, image model, prefer-free, fast/quality local pickers, theme, icon, audio, data) | 1 | immediate routing updates |
| Background jobs / queue / progress / cancel | 5 | long work runs inside a request or a fire-and-forget promise; server restart marks `answering` nodes failed |
| Undo/redo | 3 | canvas layout only; no undo for generated content, deletions on server are permanent |
| Agent / tool-calling / automation with approval | 5 | none (Ask Ponder is a fixed action menu, not an agent) |

---

## 6. AI architecture (verified)

- **Provider abstraction:** `LLMProvider` with `generate`, `capabilities`; two implementations (`ollama.ts`, `openrouter.ts`). No generic OpenAI-compatible provider, no Gemini/NVIDIA native adapters (OpenRouter can proxy some, but no local LM Studio/vLLM endpoint).
- **Roles:** `fast` and `quality` (env > saved > default precedence, `modelConfig.ts`), a "tiny" local model auto-picked for JSON, OpenRouter free-model discovery + round-robin + 60s/2h cooldowns, Ollama fallback.
- **Reliability:** per-candidate watchdogs (remote 20s first token / 30s stall / 4min cap; local 150s / 30s / 10min), empty-completion detection, `<think>` stripping, lenient JSON extraction with truncation repair.
- **Prompt orchestration:** system prompts in `prompts.ts`; profile/style/mode/why/web directives composed per stage; material grounding truncates at **9,000 chars**; web snippets are framed as untrusted.
- **Context management:** ancestor chain summaries only (`context_summary` after 5 ancestors). No embeddings, no chunk retrieval, no conversation compaction beyond that.
- **Image:** OpenRouter Images API only, `google/gemini-2.5-flash-image` default, 16:9, stored as base64 data URL inside `nodes.visual`.
- **Missing roles:** no embedding model, no TTS, no ASR, no video renderer, no per-task model routing beyond fast/quality.
- **Cost posture:** free text models + local fallback; images are the only paid dependency by default.

---

## 7. Code quality, tests, debt

**Strengths:** strict TS, zod at every boundary, small pure modules with unit tests (viewport, wheel, termparser, speech, simulations, askRouting, modelConfig), honest failure contracts (no fabricated visuals/artifacts), SSE cancellation, migration idempotence, backup safety.

**Debt / defects to carry into the plan:**

1. **Isolation holes I1–I7, I10** (section 4.2) — highest-severity.
2. **No job infrastructure.** Three routes start work after responding (`/paths/.../start`, `/maps/.../start`, and any future media) with `void runPipeline(...)`; failures are only visible on refresh; no progress/cancel/retry.
3. **Long-lived SSE coupling.** Answer streams die with the tab; no resumable job.
4. **Truncation instead of retrieval** (9k chars) — long sources cannot become reliable courses.
5. **Global derived data** (graph, connections) computed from titles, not concepts.
6. **Schema drift:** `MaterialKind` includes `"image"` but uploads reject images; `LearningPath` allows 12 sections, route caps at 8; `ExamSheet` grades free text locally.
7. **Library/Review/Library-of-cards surfaces are global** and have no workspace filter.
8. **Visual payloads inline in SQLite** (up to 20 MB): bloats DB, backups and 64 MB JSON imports; no media table.
9. **No cross-machine sync by design** (ADR-007) — keep; export is the sharing unit.
10. **Evidence Board not persisted server-side** and therefore not exportable.
11. **Docker images referenced but `docker/` directory absent** (`docker-compose.yml` points at `docker/Dockerfile.server|frontend`); compose path is broken.
12. **Workspace node_modules links required repair** in this checkout (packaging).
13. **Test gap:** no test asserts that workspace A cannot read B's graph/cards/materials/concepts — the exact property the product now depends on.

---

## 8. What Ponder already does better than the competitor (evidence-based, detailed in 03)

1. **A real thinking surface.** Branching conversation graph with term-level drill-down, why-chains, concept links and per-canvas viewport memory — deeper than a chat panel beside a lesson.
2. **Deterministic, manipulable simulations** (7 models with numerical tests) instead of static illustrations or video frames.
3. **Local-first, model-sovereign runtime**: SQLite, Ollama, user-owned keys, no accounts, no telemetry, full JSON export, validated backups.
4. **Grounding transparency**: per-answer provenance with verbatim quotes and an auditable source explorer.
5. **Open, inspectable prompt/architecture**: every stage is a named function with a schema, so behaviour can be changed without a rebuild of the product model.

Everything else in the market comparison (courses, lessons, podcast, video, habit loop) is a gap, quantified in `03`.

---

## 9. Build status (2026-12-12, after approval)

**Shipped in this build (all verified by the suite below):**

| Area | What changed | Evidence |
|---|---|---|
| Isolation | 67 API routes audited; every workspace read/write now takes `canvas_id`; ownership guards on nodes, materials, links, attempts, exams, mastery, media, jobs | `server/src/app.ts`, `server/tests/isolation.test.ts` (18 tests) |
| Schema | `concept_mastery` rebuilt with composite `(canvas_id, concept)` PK; `knowledge_cards`, `source_materials`, `practice_attempts` rebuilt with `canvas_id NOT NULL` + FK; legacy NULL rows preserved (cards/attempts inferred from node, materials to a real "Imported sources" workspace, ambiguous mastery kept in `concept_mastery_legacy`) | `server/src/db/migrateScopedLearning.ts`; migration probe against the existing 210-node database: 0 rows lost, 0 FK violations |
| Evidence Board | Persisted per workspace in `app_state`, exported/imported as v3, one-time localStorage migration | `EvidenceBoard.tsx`, `/api/canvases/:id/board` |
| Jobs | `generation_jobs` table, in-process single worker, progress/stage, cancel (queued + running via abort), retry, restart recovery, scratch cleanup | `server/src/jobs/runner.ts`, `server/tests/jobs.test.ts` |
| Media | `media_assets` table + filesystem store (`data/media/<canvasId>/`), Range streaming, honest 410 on missing file, delete row+file, workspace delete removes the directory, path-traversal guards | `server/src/media/store.ts`, `server/tests/jobs.test.ts` |
| Frontend | One-workspace-at-a-time selector on Library / Review / Knowledge graph; Review weak-spots scoped; Home connections scoped to the most recent workspace; sources pinned to the active workspace | `useActiveWorkspace.ts`, `WorkspaceSelect.tsx` |

**Current suite:** 207 backend tests / 21 files, 131 frontend tests / 11 files (338 total), `typecheck` clean.

**Not yet built (next, in roadmap order):** course/lesson model (P0.3/P0.4), ingestion + retrieval (P0.5), podcast handler (P0.6), video v1 including in-video questioning (P0.7/P1.1). The job/media layer above is the foundation they plug into; no renderer is registered yet, so `/api/jobs` only serves jobs created by future handlers.

**Known deliberate state:** jobs run single-threaded and are off during unit tests (`NODE_ENV=test`) so the queue can be driven deterministically; `CANVAS_JOB_WORKER=on` forces the worker in tests.

### Video v1 and in-video questioning (shipped after the P0 foundation)

| Piece | Implementation |
|---|---|
| Script | `pipeline/videoScript.ts` — 3–6 scenes, verbatim `source_quote` per scene, `groundScenes()` replaces any paraphrase with a real sentence from the answer |
| Voice | `media/tts.ts` — `TtsProvider` interface; Windows SAPI default (David/Zira enumerated), 0 extra dependencies, clear failure on platforms without an engine |
| Render | `media/explainer.ts` — deterministic ffmpeg slides (1280x720, 30 fps, H.264/AAC), title + up to 3 bullets, fade-in; chapters from measured audio; WebVTT built from the chapter timeline |
| Job | `jobs/videoJob.ts` — registered as `video_explain`; progress stages (script → voice per scene → render per scene), cancellation between scenes and inside ffmpeg, per-answer dedupe |
| Storage | `media_assets` (kind `video`) with `meta.chapters`, `meta.source_node_id`, `meta.caption_path`; MP4 + VTT on disk under `data/media/<canvasId>/` |
| API | `POST /api/canvases/:id/videos`, `GET /api/canvases/:id/media`, `GET /api/media/:id` (Range), `GET /api/media/:id/captions`, `DELETE /api/media/:id` — all workspace-checked |
| UI | `MediaPanel` (create from a completed answer, live progress, cancel/retry, delete) + `VideoPlayer` (chapter seek, captions, transcript) |
| In-video questioning | transcript/chapter → "Ask about this moment" sends the scene's verbatim quote as `context_text` and creates a child node of the source answer **in the same workspace** |

**Verified:** real SAPI narration (5.5 s), real MP4 (6.0 s, 87 KB) with a WebVTT cue; integration test renders a 3-scene MP4 through the job queue, asserts Range streaming, captions and that every chapter quote exists in the source answer. **Not built yet:** lesson-derived videos, checkpoint questions that pause playback, burned-in captions (captions are a sidecar track), Piper/Kokoro voices.
