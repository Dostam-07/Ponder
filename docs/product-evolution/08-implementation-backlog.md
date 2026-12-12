# 08 — Implementation Backlog

Implementation-ready work breakdown for the approved roadmap (`05`). Nothing here is implemented yet. Every task has an owner-agnostic definition of done (DoD), the files it will touch, and the test that proves it.

**Global DoD (applies to every task):**

1. `npm run typecheck` clean in all three workspaces.
2. New behaviour covered by at least one unit test and, for routes, one integration test using the existing `createApp` harness with a temp DB.
3. No route returns or writes a row without verifying `canvas_id`.
4. No new `any`, no unvalidated JSON crossing a boundary (zod at entry).
5. No hardcoded colours/spacing in UI; existing tokens only.
6. Failure path implemented and surfaced (not swallowed).
7. Documentation updated in `docs/product-evolution/` or README only if the user-visible behaviour changed.

**Environment prerequisite (blocking, 0.5 day):**

- Recreate npm workspace links (`npm install`), or repair `node_modules/@canvas-learn/*` junctions; otherwise all tests fail to resolve `@canvas-learn/shared` (observed in this checkout).
- Fix `docker-compose.yml` paths or remove the compose file until `docker/` exists (currently references two missing Dockerfiles).
- Add a `preflight` script: Node ≥22, writable data dir, ffmpeg presence reported (warning, not failure, until media ships).

---

## Phase 0 — Foundations (gated; nothing else starts until green)

| ID | Task | Files | Depends | Est | DoD / test |
|---|---|---|---|---|---|
| 0.1 | Isolation migration: composite `concept_mastery(canvas_id, concept_key)`; backfill from existing rows into the node's canvas where unambiguous, else an `Imported` canvas; `canvas_id NOT NULL` on `knowledge_cards`, `practice_attempts`, `source_materials`; add missing FKs | `server/src/db/schema.ts`, `migrate.ts`, `learningRepos.ts` | — | 2 d | Migration idempotent (`runMigrations` twice); legacy DB fixture migrates with zero row loss; `fsrs.test.ts` + `spacedReview.test.ts` updated and green |
| 0.2 | `requireCanvas` + `assertOwned` helpers; apply to all 67 routes; foreign id → 404 | `server/src/app.ts` (split helpers into `server/src/http/ownership.ts`) | 0.1 | 3 d | Isolation suite (`tests/isolation.test.ts`) green |
| 0.3 | De-globalise graph/connections/library/cards/materials/search/exam: require explicit scope; connections becomes workspace-only; search supports `?scope=all` | `app.ts`, `repos.ts`, `learningRepos.ts` | 0.2 | 2 d | A/B fixture: graph and connections return only A rows; `/api/search?scope=all` is the only multi-workspace read |
| 0.4 | Validate `parent_id` on ask/node-create; validate `node_id` on practice/answer, recall, cards, visual | `app.ts` | 0.2 | 1 d | Foreign `parent_id` → 400; foreign `node_id` → 404 |
| 0.5 | Persist Evidence Board in `app_state['board:<canvasId>']` (migrate localStorage once) and include it in export/import v3 | `EvidenceBoard.tsx`, `app.ts`, `api.ts`, `packages/shared` | 0.2 | 2 d | Board survives browser change; export→import round-trips entries; board never readable from another workspace |
| 0.6 | Server-side workspace filter plumbing: shared `scope` query param + client query keys | `api.ts`, `LibraryPage`, `ReviewPage`, `GraphPage`, `SourcesPanel` | 0.3 | 2 d | Toggling scope issues exactly one request with the param; stale cache keys cannot mix workspaces |
| 0.7 | Test harness: `tests/isolation.test.ts` with two fully-populated workspaces (nodes, cards, materials, chunks, artifacts, media, jobs) | `server/tests/` | 0.2–0.6 | 2 d | 40+ assertions, one per resource × read/write |

**Exit criteria for Phase 0:** isolation suite green; no route in `app.ts` lacks an ownership check; export remains the only multi-workspace read; existing 306 tests still pass.

---

## Phase 1 — Jobs, media, storage

| ID | Task | Files | Depends | Est | DoD / test |
|---|---|---|---|---|---|
| 1.1 | `generation_jobs` + `media_assets` tables and repos | `schema.ts`, `migrate.ts`, `db/jobs.ts`, `db/media.ts` | 0.1 | 2 d | Insert/claim/finish/cancel covered by repo tests; cascade delete removes rows |
| 1.2 | In-process worker: claim, retry (max 2), progress, cancel, boot recovery | `server/src/jobs/worker.ts`, `handlers/index.ts` | 1.1 | 3 d | Fake slow handler: progress increments, cancel lands ≤2 s, restart marks interrupted, retry succeeds |
| 1.3 | Job API: `GET /api/jobs/:id`, `POST /api/jobs/:id/cancel`, `POST /api/jobs/:id/retry`, SSE stream | `app.ts` | 1.2 | 2 d | Cross-workspace job id → 404; SSE closes on terminal state; no leaked interval |
| 1.4 | Media store: write/read/stream/delete, MIME sniff, path safety, Range, free-space preflight | `server/src/media/store.ts`, `app.ts` | 1.1 | 3 d | Path traversal rejected; Range returns 206; delete removes files; serving B's asset → 404 |
| 1.5 | Migrate legacy base64 pictures into `media_assets` (one-time job, idempotent) | `server/src/media/migrateVisuals.ts` | 1.4 | 2 d | Node visual still renders; DB size drops; re-run is a no-op |
| 1.6 | `JobStatus` UI (progress, stage, cancel, retry) + docked media player shell | `frontend/src/components/jobs/*`, `media/*` | 1.3 | 3 d | Survives navigation and reload; cancelled job shows prior asset |

---

## Phase 2 — Course and lesson

| ID | Task | Files | Depends | Est | DoD / test |
|---|---|---|---|---|---|
| 2.1 | Course schema (`courses/modules/lessons/prerequisites/progress`) + repos | `schema.ts`, `db/courseRepos.ts`, `packages/shared/src/course.ts` | 1.1 | 3 d | CRUD + ordering + cascade tests; ordering unique per module |
| 2.2 | Plan generator: source + profile → structured plan JSON (objectives, minutes, prereqs, chunk anchors); validator rejects thin plans | `pipeline/plan.ts`, prompts | 2.1, 3.2 | 4 d | Malformed/partial JSON repaired or rejected with reason; every lesson maps to ≥1 chunk or is explicitly "model knowledge" |
| 2.3 | Plan API + approval flow (`POST /courses/plan`, `POST /courses`, `PATCH /courses/:id/plan`) | `app.ts` | 2.2 | 3 d | Editing then approving persists exactly the edited plan; unapproved plan creates nothing |
| 2.4 | Lesson generator: plan item + retrieved chunks → `LessonBlock[]`; per-lesson job; resumable | `pipeline/lesson.ts`, job handler | 2.1, 3.3 | 5 d | 6-lesson course generates with per-lesson status; failure leaves others intact; regeneration replaces only that lesson |
| 2.5 | Lesson reader UI (block renderer, progress rail, check-yourself, mark complete, next) | `components/course/LessonReader.tsx` | 2.4 | 5 d | All block types render; completion persists; next locked until complete; failed lesson has retry + "ask on canvas" |
| 2.6 | Course panel (Plan/Lessons/Media tabs, drag reorder with keyboard alternative) | `components/course/CoursePanel.tsx`, `CanvasPage.tsx` | 2.3–2.5 | 5 d | Keyboard-only reorder works; panel traps focus and closes on Esc; no layout shift of the canvas |
| 2.7 | Resume + Home "Continue" block + course badge in Canvas list | `HomePage.tsx`, `Sidebar.tsx`, `AppShell.tsx` | 2.5 | 2 d | Continue opens the exact workspace+lesson; no cross-workspace merged view |

---

## Phase 3 — Ingestion and retrieval

| ID | Task | Files | Depends | Est | DoD / test |
|---|---|---|---|---|---|
| 3.1 | Extraction adapters: PDF (page offsets), DOCX, PPTX, EPUB, TXT/MD/HTML; normalized `{page, text}` units | `server/src/ingest/*` | 1.2 | 5 d | Fixture per format yields expected page count; corrupt file → actionable 422; no HTML script content |
| 3.2 | Chunking + local embeddings + `source_chunks`; `embed` role in router; model-change re-embed | `server/src/retrieval/*`, `llm/router.ts` | 3.1 | 4 d | Chunk boundaries respect pages; cosine ranking sanity test with fixed vectors; identical query in A/B never returns cross-workspace chunks |
| 3.3 | Retrieval service contract + prompt integration (replace 9k slice) | `pipeline/prompts.ts`, `retrieval/service.ts` | 3.2 | 3 d | Long PDF lesson cites content past page 20; prompt size bounded (≤8k tokens) |
| 3.4 | YouTube ingestion (captions via yt-dlp or innertube) + timestamp locators; clear error when no captions/blocked | `ingest/youtube.ts` | 3.2 | 3 d | 45-min captioned video → chunks with timestamps; no-caption video → explicit message |
| 3.5 | Collections UI (multi-file, progress per file, locator display, citation jump) | `SourcesPanel`, `MaterialDialog` | 3.1–3.3 | 3 d | 10-file collection extracts in parallel jobs; citation opens the right page |

*(OCR, audio-file transcription: deferred to P1.5/P2.)*

---

## Phase 4 — Podcast

| ID | Task | Files | Depends | Est | DoD / test |
|---|---|---|---|---|---|
| 4.1 | TTS adapter interface + Piper/Kokoro runner (child process, ONNX), voice catalog, license/size check | `server/src/media/tts/*` | 1.4 | 4 d | Two distinct voices; ≤2× realtime on reference machine; missing binary → typed error |
| 4.2 | Podcast script generator (two speakers, grounded, chaptered) | `pipeline/podcast.ts` | 2.4, 3.3 | 3 d | Rejects unsupported claims not in chunks; chapter count matches script |
| 4.3 | Audio assembly: per-turn wav → normalize → concat → mp3; chapters + transcript | `media/audio.ts` | 4.1 | 3 d | Duration within 10% of estimate; transcript matches audio; cancel leaves no file |
| 4.4 | Podcast player UI (chapters, transcript sync, speed, download, docked player) | `components/media/PodcastPlayer.tsx` | 4.3 | 3 d | Seek by transcript line; download plays externally; switching workspace stops playback with a notice |

---

## Phase 5 — Video

| ID | Task | Files | Depends | Est | DoD / test |
|---|---|---|---|---|---|
| 5.1 | Video script generator (≤8 scenes, headline, narration, visual spec, chunk ids) | `pipeline/video.ts` | 2.4 | 4 d | Scene durations sum to target ±5%; every scene has a visual spec or an explicit "title card" |
| 5.2 | Deterministic scene renderer (Mermaid/chart/sim → SVG → PNG at 1280×720 / 1920×1080) | `media/scene.ts` | 5.1 | 5 d | All supported visual kinds render; missing font degrades to a system font; no blank frame |
| 5.3 | Narration timing + caption cues (.srt) | `media/captions.ts` | 4.1 | 2 d | Cues never overlap; each ≤2 lines, ≤42 chars/line |
| 5.4 | ffmpeg composition: frames + audio + fades + burned captions + chapters | `media/video.ts` | 5.2, 5.3 | 4 d | 4-min 720p MP4 plays in browser and VLC; sidecar SRT and chapters.json valid |
| 5.5 | Per-scene retry + cancel + temp cleanup | job handler | 5.4 | 2 d | Failing scene 4 re-renders only scene 4; cancel removes temp dir |
| 5.6 | Video UI (thumbnail scenes, chapter list, quality choice with time estimate, downloads) | `components/media/VideoPlayer.tsx` | 5.4 | 4 d | Chapters seek correctly; caption toggle works; size/duration shown |

**Video spike (must precede 5.1, 2 days):** render one 60-second scene with real TTS + Mermaid + captions and measure. If ≤90 s at 720p, proceed; otherwise cap at 5 scenes / 24 fps and record the decision.

---

## Phase 6+ — Differentiation backlog (P1/P2, decomposed at kickoff)

Pre-decomposed epics only; each must be re-estimated after Phase 5:

- **D1 Interactive scenes** (selection → grounded Ask; checkpoint questions; scene→node).
- **D2 Curriculum intelligence** (prereq evaluation, objective mastery, next-best with explanation, remedial insertion).
- **D3 Evidence-backed lessons** (block-level citations, course citation report).
- **D4 Scoped concept graph** (concept nodes/edges from objectives + chunks, keep existing SVG).
- **D5 Spoken recall** (ASR loop, adaptive difficulty, recap → mastery).
- **D6 Exam grading + analytics** (server-side free-text grading, objective accuracy, retention).
- **D7 Agent with approval** (typed actions, confirmation sheet, undo, activity log).
- **D8 Portable course package** (zip with lessons, media, captions, citations; import rewrite).
- **D9 Desktop/offline** (PWA/Tauri, model preflight, offline playback).

---

## Testing strategy

**Unit (Vitest, pure):** chunker boundaries, embedding cosine, caption timing, scene spec → SVG, TTS voice mapping, plan/lesson validators, model-role resolution with workspace overrides, job state machine.

**Integration (existing `createApp` + temp DB):**
- Isolation matrix (Phase 0.7) — the regression gate for the product's core constraint.
- Job lifecycle: queued → running → succeeded / failed → retry; cancel; restart recovery.
- Media: write → stream (Range) → delete; cross-workspace 404.
- Course: plan edit → approve → generate → complete → resume; regenerate plan preserves started course.
- Retrieval: fixed corpus, fixed query, per-workspace results; long-doc coverage assertion.

**Golden files (new):** one 3.5-minute lesson, one 6-minute podcast, one 4-minute video rendered from a frozen fixture (text + specs, no LLM). Tests assert duration ±10%, caption count > 0, chapter count == scene count, file size < budget. Visual regressions are checked by extracting 3 frames and comparing dimensions/entropy, not pixel-perfect (fonts differ per OS).

**Manual/UX verification (required before calling a phase done):** Chrome at 390×844, 768×1024, 1440×900; keyboard-only pass; `prefers-reduced-motion`; screen-reader labels on new controls; no horizontal scroll; contrast checked against theme tokens (report measured values, never assumed).

**Performance budgets:** panel open < 100 ms; lesson reader first paint < 300 ms (local); job polling ≤1 req/s per client; retrieval < 150 ms for 20k chunks; podcast render ≤2× realtime; video 720p ≤2× realtime (or documented fallback).

---

## Risk register and rollback

| Risk | Trigger | Rollback |
|---|---|---|
| Isolation migration data loss | Backfill ambiguous rows | Migration runs inside a transaction with a pre-migration snapshot (existing backup manager); abort on any FK violation |
| Local TTS unavailable | Missing binary/model | Job fails with install instructions; text lesson and browser read-aloud still work |
| ffmpeg absence | Not installed | Video CTA disabled with a clear requirement; podcast fails gracefully |
| Render too slow | Spike > 90 s/min | Drop to 5 scenes / 24 fps / 720p; document the limit in UI |
| Storage growth | `data/media` > threshold | Show per-workspace usage in Settings; delete/export actions; orphan sweep |
| Scope creep into LMS | Any cohort/certificate request | Reject per `04` §5 and `05` non-goals |

---

## Order of work (single engineer, realistic)

```
Wk 1:      0.1 0.2 0.4            (isolation core)
Wk 2:      0.3 0.5 0.6 0.7        (de-globalise + tests)
Wk 3–4:    1.1–1.3 1.6            (jobs)
Wk 4–5:    1.4 1.5                (media store + visual migration)
Wk 5–7:    2.1 2.2 2.3            (course + plan)
Wk 7–9:    2.4 2.5 2.6 2.7        (lessons + panel + resume)
Wk 9–11:   3.1 3.2 3.3            (extraction + retrieval)
Wk 11–12:  3.4 3.5                (YouTube + collections)
Wk 13–14:  4.1 4.2 4.3 4.4        (podcast)
Wk 15–18:  5.1–5.6                (video, including spike)
```

P1 work begins only after the Phase 5 exit criteria pass, and only with a written decision on the two open questions: (a) frame-based vs component-based renderer, (b) local ASR (whisper.cpp) vs browser-only speech.
