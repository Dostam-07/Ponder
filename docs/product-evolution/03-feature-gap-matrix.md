# 03 — Feature Gap Matrix

Classification key:
**1** verified in Ponder · **2** in Ponder, needs improvement · **3** partial in Ponder · **4** Wondering-only (missing) · **5** Ponder-only · **6** both, one clearly better · **7** beyond both · **8** unverifiable.

Evidence for Ponder references `01-ponder-product-audit.md`; evidence for Wondering references `02-wondering-competitive-analysis.md`.

---

## 1. Master matrix

| # | Capability | Ponder | Wondering | Class | Winner today |
|---|---|---|---|---|---|
| 1 | Infinite canvas with branching conversation graph | React Flow, term-level branches, why-chains, links, per-canvas viewport, undo/redo | Canvas: movable cards, branches, notes, highlights, share link | **6** | **Ponder** (deeper graph, LOD/culling, concept links) |
| 2 | Course object (sections → lessons, ordered, editable plan) | single 8-section outline per canvas; no lessons | full course plan, editable before build, ordered unlock | **4** | Wondering |
| 3 | Bite-sized lesson content | answers are 180–280-word cards, not lessons | 3-minute lessons, visual, paginated | **4** | Wondering |
| 4 | Lesson reader with progress + resume | none | read/listen/watch, completion, unlock next | **4** | Wondering |
| 5 | Lesson podcast (multi-voice, stored audio) | browser TTS reads an answer; spoken recap with no file | per-lesson podcast episodes, talk to podcast | **4** | Wondering |
| 6 | Lesson video (narrated, on demand) | none | per-lesson narrated video, interactive | **4** | Wondering |
| 7 | Interactive video (select inside playback → ask) | none | yes | **4** | Wondering |
| 8 | Spoken live quiz / live tutor | none (voice *input* only, no spoken tutor) | Live Challenge + Live Tutor | **4** | Wondering |
| 9 | Adaptive curriculum / prerequisite sequencing | none (flat outline) | ordering + jump-ahead; adaptivity unverified | **4** | Wondering (ordering only) |
| 10 | Practice question generation (5 types) | MCQ, fill-blank, order, short answer, scenario | flashcards, MCQ, cloze, ordering, short answer | **6** | Tie (Ponder adds scenario + deterministic grading) |
| 11 | AI grading of written answers | yes in Practice/Recall; **no** in Exam | yes (short written explanations) | **2/3** | Wondering (uniform), Ponder better feedback |
| 12 | Spaced repetition | ts-fsrs on nodes, cards, global concept mastery | FSRS, global across courses, per-course review block | **6** | **Wondering** (scoped UX + review quotas), Ponder stronger per-node depth |
| 13 | Workspace-scoped learning state | mostly, with 7 verified leaks (I1–I7) | no workspace concept at all (global by design) | **2** | Requirement-relevant: **must be Ponder** |
| 14 | Source ingestion — PDF | yes (25 MB, naive text) | yes (50 MB) | **2** | Tie (size), Wondering more robust |
| 15 | Source ingestion — article URL | yes (fetch + strip) | yes | **6** | Tie |
| 16 | Source ingestion — YouTube | no | yes (captions) | **4** | Wondering |
| 17 | Source ingestion — podcast/audio | no | Apple Podcasts w/ transcript | **4** | Wondering |
| 18 | Source ingestion — images/scans (OCR) | no | up to 10 photos | **4** | Wondering |
| 19 | Source ingestion — DOCX/PPTX/EPUB | no | no (PDF only) | **1/5** | Both absent |
| 20 | Multiple sources per workspace | yes (text/url/pdf), but global leakage | per-course sources | **2** | ~Tie |
| 21 | Provenance / citation audit per answer | verbatim quote + sourced/context/uncertain | none public | **5** | **Ponder** |
| 22 | Web research inside the product | DDG snippets, no URLs, degraded | AI tutor can search the web | **2** | Wondering (usable), Ponder (transparent) |
| 23 | Deterministic interactive simulations | 7 models, numerical tests | none (static visuals) | **5** | **Ponder** |
| 24 | Diagrams / charts / tables / timelines | Mermaid + Recharts + tables | diagrams in lessons | **6** | **Ponder** (learner-invoked, multiple types) |
| 25 | Generated images | OpenRouter image API, persisted | lesson visuals (mechanism unknown) | **6** | Tie / Ponder (user-owned key) |
| 26 | Flashcards / knowledge cards | yes, FSRS, deck import | yes, "knowledge cards" | **6** | Tie |
| 27 | Exams / test-me | yes, 3–10 questions, weak-spot weighted | quizzes per lesson + live challenge | **6** | Ponder (formal exam), Wondering (spoken) |
| 28 | Learning analytics | streak/stars/activity only | streak, accuracy, activity; pattern analysis via Wondy | **2** | Wondering |
| 29 | Habit mechanics | streak + stars (global) | streaks, freezes, XP, friend streaks, calendar | **4** | Wondering |
| 30 | Public course library / social discovery | none (by design) | yes | **5** (deliberate) | Not a goal |
| 31 | Cross-device sync | no (by design) | account sync | **5** (deliberate) | Not a goal |
| 32 | Offline capability | runs locally, but needs LLM (Ollama works offline once models are pulled) | explicitly online-only | **5** | **Ponder** |
| 33 | Local models / user-owned keys | Ollama + OpenRouter; no OpenAI-compatible endpoint | cloud only | **5** | **Ponder** |
| 34 | Data portability | full JSON export/import + SQLite backups | account only | **5** | **Ponder** |
| 35 | Multi-language lesson generation | prompt-level only (no UI) | 70+ content languages | **3/4** | Wondering |
| 36 | Agent / tool-calling with approval | none | Wondy + MCP | **4** | Wondering |
| 37 | Background job system (progress/cancel/retry) | none | implicit (async media + notification) | **4** | Wondering |
| 38 | Provenance-linked course generation | sources → answer provenance only | sources → whole course | **3** | Wondering (breadth) |
| 39 | Evidence board | yes (localStorage only) | none | **5** | **Ponder** |
| 40 | Knowledge graph | global, title-derived | none | **3** | **Ponder** (needs scoping + real concepts) |
| 41 | Search across everything | yes (SQL LIKE) | per-course saved items only | **5** | **Ponder** |
| 42 | Exportable lesson media (mp4/mp3/srt) | none | not advertised | **8** | Unknown |
| 43 | Certificates | no | no (explicit) | — | Neither |
| 44 | Mobile native apps | responsive web only | iOS + Android | **4** | Wondering |
| 45 | Accessibility of generated media (captions/transcripts) | n/a (no media) | unverified | **8** | Unknown |

---

## 2. Gap narratives (only the gaps that change the product)

Each block: what Wondering does → how it works → what Ponder does now → what is missing → why it matters → what to build → how → complexity → dependencies → priority.

### G1. Course as a first-class, editable artifact
- **Wondering:** proposes name, goal, sections, ordered lessons; learner edits focus/depth, confirms, then content is generated. Course is the unit of navigation, progress and review.
- **Ponder:** `POST /api/canvases/:id/path` returns a flat `sections[]` (≤8) with bullet points. Starting a section creates one canvas node. Only one path per canvas; regenerating deletes it. No lessons, no order enforcement, no completion.
- **Missing:** course entity, module/lesson hierarchy, lesson content, ordering rules, completion state, resume point, plan approval.
- **Why it matters:** without it, Ponder cannot be a learning product — every session starts from a question, and nothing accumulates into a curriculum.
- **Build:** `courses` → `modules` → `lessons`, all `canvas_id`-scoped; a plan-approval screen; one canonical lesson document that later feeds text, audio and video.
- **Complexity:** High (schema + generation + UI), but reuses the existing outline generator and node renderer.
- **Depends on:** job system (G5), lesson content schema, workspace isolation fixes (G10).
- **Priority:** **P0.**

### G2. Lesson content and reader
- **Wondering:** each lesson is a visual, 3-minute, paginated read with diagrams; ends with practice.
- **Ponder:** the nearest artifact is a 180–280-word node card with optional sections and a diagram.
- **Missing:** lesson-level structure (objectives, 3–6 blocks, worked example, check-yourself), completion, next-lesson routing.
- **Why it matters:** it is the surface where learning actually happens; everything else (audio, video, review) derives from it.
- **Build:** `lessons.content` JSON blocks (`prose`, `diagram`, `callout`, `example`, `check`), rendered in a workspace panel; completion write on scroll-to-end + practice pass.
- **Complexity:** Medium.
- **Depends on:** G1, existing visual pipeline.
- **Priority:** **P0.**

### G3. Lesson audio (podcast) pipeline with stored media
- **Wondering:** a lesson can be listened to as a podcast episode, generated on demand and delivered later (notification on iOS). A "Live Podcast" mode lets the learner talk to the episode.
- **Ponder:** browser `speechSynthesis` reads an answer; a spoken recap is generated as text and spoken live. Nothing is stored, downloadable, or multi-voice.
- **Missing:** script format, multi-speaker synthesis, audio file storage, player with transcript/chapters, download.
- **Why it matters:** it is one of the two flagship paid features and the cheapest of the two to build.
- **Build:** two-speaker script from the lesson → local TTS (Piper/Kokoro ONNX) or optional cloud key → mp3 + transcript + chapters → `media_assets` row → player.
- **Complexity:** Medium-High (TTS integration + rendering + storage).
- **Depends on:** G5 job system, G1/G2, `media_assets`.
- **Priority:** **P0.**

### G4. Lesson video pipeline
- **Wondering:** narrated lesson video generated on demand from an existing lesson, interactive (select content to ask), metered.
- **Ponder:** none.
- **Missing:** the entire chain: script → scenes → per-scene visual → narration → timeline → render → captions → chapters → player.
- **Why it matters:** it is the single most visible capability Ponder lacks, and the one reviewers use to categorise the product.
- **Build:** canonical video script (5–8 scenes, 20–45 s each) → per-scene visual from the existing deterministic visual system (Mermaid/chart/sim/frame) with optional generated images → TTS per scene → Remotion (React → MP4) render with ffmpeg → captions from the narration → chapters per scene → scene→source anchors.
- **Complexity:** High.
- **Depends on:** G2, G3 (TTS), G5 (jobs), media storage, ffmpeg.
- **Priority:** **P0** (v1: deterministic visual scenes + VO + burned captions; v2 interactive in P1).

### G5. Asynchronous job system with progress, cancel, retry
- **Wondering:** media generation is explicitly asynchronous with a "ready" notification.
- **Ponder:** three routes launch work after sending the response (`void runPipeline(...)`), no progress record, no cancel, no retry; a restart marks `answering` nodes failed.
- **Missing:** job table, worker, progress events, cancellation, retries, per-workspace context.
- **Why it matters:** video/audio cannot be built on fire-and-forget promises; every new media feature would otherwise duplicate error handling.
- **Build:** `generation_jobs` (canvas_id, kind, target, state, progress, error, cancel_requested) + single in-process worker (SQLite is enough for a single-user app) + SSE/`GET /api/jobs/:id` polling + type-specific handlers.
- **Complexity:** Medium.
- **Depends on:** nothing; it is the foundation.
- **Priority:** **P0** (build first).

### G6. Media assets and storage
- **Wondering:** serves rendered podcasts/videos from its cloud.
- **Ponder:** images are base64 data URLs inside `nodes.visual` (up to 20 MB), inflating the DB, backups and the 64 MB import limit.
- **Missing:** a media table, files on disk, MIME/duration/size metadata, workspace-owned paths, download/export, cleanup on delete.
- **Build:** `data/media/<canvasId>/<assetId>.<ext>`, `media_assets` row, `GET /api/media/:id` with ownership check, cascade cleanup, thumbnails for video.
- **Complexity:** Low-Medium.
- **Depends on:** G5.
- **Priority:** **P0.**

### G7. Ingestion breadth and fidelity
- **Wondering:** PDF ≤50 MB, up to 10 photos (OCR), public article, YouTube captions, Apple Podcasts transcript, book title.
- **Ponder:** text, URL, `.txt/.md/.html/.pdf` (25 MB, regex PDF text), 9k-char grounding window.
- **Missing:** DOCX/PPTX/EPUB, YouTube, audio, images/OCR, multi-document collections, locators (page/timestamp), retrieval over long documents.
- **Why it matters:** "turn this into a course" only works if the material is actually read; 9k chars is ~6 pages of a 300-page book.
- **Build:** extraction adapters (mammoth for DOCX, a PPTX parser, `youtube-transcript`/yt-dlp captions, PDF box with page offsets, Tesseract.js or local OCR optional) + chunking + local embeddings + retrieval per lesson; store `locator` on citations.
- **Complexity:** High (breadth), Medium per adapter.
- **Depends on:** G5, embeddings table, isolation.
- **Priority:** **P0** for DOCX/PPTX/YouTube + chunked retrieval; **P1** for audio/OCR.

### G8. Real retrieval (embeddings) instead of truncation
- **Wondering:** not described; its courses are built from the whole source.
- **Ponder:** `materialGrounding` slices the first 9,000 characters and inlines it.
- **Missing:** chunk store, embeddings, scoped retrieval, citation mapping to chunk.
- **Why it matters:** long books/papers produce courses that silently ignore 95% of the content.
- **Build:** `source_chunks` + embeddings via Ollama (`nomic-embed-text`) or `transformers.js`; retrieve top-k per lesson/query, filtered by `canvas_id`; quote the chunk in provenance.
- **Complexity:** Medium.
- **Depends on:** G7.
- **Priority:** **P0.**

### G9. Spoken learning (live tutor / live quiz)
- **Wondering:** Live Challenge (spoken quiz, 5 rounds, adaptive, ≤10 min), Live Podcast (talk to the episode), Live Tutor.
- **Ponder:** voice *input* via browser SpeechRecognition and TTS read-aloud; no turn-taking tutor, no spoken quiz, no barge-in.
- **Missing:** spoken session state machine, ASR, adaptive question selection, recap.
- **Why it matters:** spoken recall is a genuinely better retention signal than multiple choice, and Ponder already grades free text.
- **Build:** browser ASR (no new dependency) + existing TTS + a session loop over the workspace's lessons; fall back to typed answers when unsupported.
- **Complexity:** Medium (client-heavy).
- **Depends on:** G1/G2, exam/recall endpoints.
- **Priority:** **P1.**

### G10. Workspace isolation hardening
- **Wondering:** has no workspace concept (global by design) — not a model to copy.
- **Ponder:** 7 verified leaks (audit §4.2).
- **Why it matters:** it is a stated non-negotiable product constraint, and every new feature multiplies the surface.
- **Build:** add `canvas_id` to mastery (composite PK), make `knowledge_cards/source_materials/practice_attempts.canvas_id` NOT NULL, scope graph/connections/library/cards/search/exam by explicit parameter, validate `parent_id`/`node_id`/`material_id` ownership on every route, add an isolation test suite.
- **Complexity:** Medium (touches many routes + one migration).
- **Depends on:** nothing.
- **Priority:** **P0** (do it before new features ship).

### G11. Adaptive curriculum & mastery
- **Wondering:** ordered unlocking + jump-ahead; adaptivity not evidenced.
- **Ponder:** none; FSRS exists but only per node/card/concept.
- **Missing:** prerequisite edges between lessons, mastery estimate per objective, next-best-lesson selection, remedial insertion.
- **Why it matters:** this is where Ponder can beat Wondering rather than match it: the graph already knows how ideas connect.
- **Build:** lesson prerequisites + objective tags; mastery from practice/recall/exam aggregated per objective; scheduler that picks the next lesson by prerequisite satisfaction + weakest objective.
- **Complexity:** High.
- **Depends on:** G1/G2, scoped mastery, concept graph.
- **Priority:** **P1.**

### G12. Learning analytics that mean something
- **Wondering:** streak, accuracy, activity; Wondy analyses patterns.
- **Ponder:** streak/stars/activity/counts (`stats.ts`).
- **Missing:** retention curves, time-to-mastery, per-concept accuracy, weak-spot trends, per-workspace views.
- **Build:** derive from existing `practice_attempts`, `concept_mastery_v2`, lesson progress; no new event pipeline needed.
- **Complexity:** Medium.
- **Depends on:** G10, G11.
- **Priority:** **P2.**

### G13. Agent with approval (Wondy parity, workspace-scoped)
- **Wondering:** Wondy analyses learning, suggests topics, generates media from articles, saves notes; MCP for external agents.
- **Ponder:** fixed action menu (Ask Ponder), no tool calls, no plan/approval.
- **Why it matters:** it is where the market is moving, and Ponder's local tool surface is already rich (sources, cards, paths, maps, visuals).
- **Build:** a planner that emits typed actions (`create_lesson`, `generate_podcast`, `add_source`, `make_cards`), a confirmation sheet, an execution log, and an undo token per action; all actions bound to the active workspace; local-only API behind a token for MCP-style access.
- **Complexity:** High.
- **Depends on:** G5 (jobs), G1, audit log.
- **Priority:** **P1/P2** (P2 for MCP surface).

### G14. Habit mechanics (deliberate non-goal)
Wondering's streaks/freezes/XP/friend streaks are engagement machinery for a consumer daily habit. Ponder's streak/stars already exist globally. Recommendation: **do not build** friend streaks, XP leagues, public libraries or calendar nagging — they conflict with the local-first, single-user, thinking-first positioning and with ADR-007. The one habit mechanic worth adding is **"continue this course" resume**, which is functional rather than gamified.

---

## 3. Feature decisions (reuse / improve / merge / defer / do-not-build)

**Reuse as-is:** SSE answer pipeline, visual system (Mermaid/chart/table/timeline/simulations), FSRS scheduler, provenance audit, source summaries, artifact generation, backup manager, model router.

**Improve, do not rebuild:** learning paths → courses/lessons (extend `learning_paths`, do not add a parallel "course" concept with duplicate UI); knowledge graph → concept graph (extend `/api/knowledge-graph`, scope it, keep the visual); source explorer → collections (extend materials); review → add workspace filter; exam → server-side free-text grading.

**Merge:** Learning Path panel and Thinking Map are both "structure of this workspace" panels — one panel with two tabs. Practice, Recall and Exam share question rendering — one item renderer.

**Defer:** OCR/audio ingestion, multi-language UI, mobile apps, live tutor with cloud ASR, video v2 interactivity.

**Do not build:** cross-workspace graph or memory, accounts/cloud sync, public course library, friend streaks/leagues, certificates, mock/demo media, a second note system.
