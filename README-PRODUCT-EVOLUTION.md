# Ponder — Product Evolution Audit & Roadmap (Executive Summary)

**Prepared:** 2026-12-12 · **Repository:** commit `66f04b7` · **Competitor:** https://wondering.app/ (evidence checked 2026-12-12)
**Status:** audit complete, **approved, and implementation started (P0.1 + P0.2 shipped).** See "Build status" below.

**Decision recorded:** in-video questioning is **required in video v1**, not deferred to P1 — selecting a caption or scene opens a grounded Ask inside the same workspace, and a checkpoint question can pause playback and write to mastery.

**Full pack:** [`docs/product-evolution/`](docs/product-evolution/)

| Doc | Contents |
|---|---|
| [01 — Product audit](docs/product-evolution/01-ponder-product-audit.md) | Verified repository, feature and isolation audit |
| [02 — Competitor analysis](docs/product-evolution/02-wondering-competitive-analysis.md) | Wondering features, workflows, Free/Pro/Max, sources |
| [03 — Gap matrix](docs/product-evolution/03-feature-gap-matrix.md) | 45-capability comparison + 14 gap narratives |
| [04 — Strategy](docs/product-evolution/04-ponder-product-strategy.md) | Positioning, pillars, seven differentiation bets |
| [05 — Roadmap](docs/product-evolution/05-enhancement-roadmap.md) | P0/P1/P2 with acceptance criteria |
| [06 — Architecture](docs/product-evolution/06-technical-architecture-proposal.md) | Jobs, media, retrieval, DB, isolation contract |
| [07 — UX & flows](docs/product-evolution/07-ux-user-flows.md) | IA, six journeys, screen-level states |
| [08 — Backlog](docs/product-evolution/08-implementation-backlog.md) | Phased tasks, tests, budgets, rollback |

---

## Verification summary

- **Executed:** 293 backend tests, 131 frontend tests (424 total) pass; `typecheck` clean and the production frontend build succeeds.
- **Inspected:** 67 API routes (76 now), 12 tables (14 now), ~12.8k lines of product code, all prompts/providers, the canvas UI, settings, backups, export/import.
- **Competitor evidence:** Wondering-owned pages (`/`, `/docs`, `/canvas`, `/upgrade`, `/learn/*`, `/explore`, `/terms`, 12 comparison pages, 3 blog guides), App Store + Google Play listings, plus two third-party reviews for cross-checking. Max pricing is third-party (`$29.99/mo`, `$199.99/yr`); Max limits and video/podcast technical specs are **not published** and are recorded as unknown, not guessed.

---

## Build status (2026-12-12)

**Phase 0 — workspace isolation: shipped.** The seven verified leaks are fixed: a composite `(canvas_id, concept)` mastery key, NOT NULL workspace ownership on cards/materials/attempts, scoped graph/connections/library/review/exam/search, ownership checks on every foreign id, and an 18-test isolation suite (`server/tests/isolation.test.ts`) that proves A cannot read, infer from, or write B's data. The Evidence Board moved from `localStorage` to per-workspace storage and travels in export v3.

**Phase 1 — job + media foundation: shipped.** `generation_jobs` with progress, stage, cancel (queued and running), retry and restart recovery; `media_assets` with a filesystem store under `data/media/<canvasId>/`, Range streaming for seeking, honest 410 for missing files, cascade cleanup on workspace delete, and path-traversal guards. 14 new tests cover the lifecycle.

**Migration safety:** the scoping migration was probed against the existing database (23 workspaces, 210 nodes, 3 sources, 1 card, 1 attempt): 0 rows lost, 0 foreign-key violations; the one "global" source became a real "Imported sources" workspace instead of leaking into every tab.

**Phase 5 (video v1) — shipped early, because it was the requested capability.** A completed answer in a workspace can now become a narrated, captioned 720p MP4: the model writes a 3–6 scene script, every scene's quote is verified against the answer (a paraphrase is replaced with a real sentence), the local system voice narrates (Windows SAPI by default; the provider interface is ready for Piper/Kokoro), and ffmpeg renders deterministic slides. Chapters and WebVTT captions are stored with the asset.

**In-video questioning — shipped as part of v1.** In the player, clicking a transcript line or "Ask about this moment" sends that scene's verbatim passage as context and creates a node **on the same canvas**, as a child of the source answer. Nothing leaves the workspace.

**Verified for real:** the local voice produced 5.5 s of audio and the renderer a 6.0 s MP4 with a WebVTT cue (87 KB); the integration test renders a real 3-scene MP4 through the queue with a stubbed voice.

**Phase 2 — courses, plan approval, lessons: shipped.** `courses` → `course_modules` → `lessons` → `lesson_progress`, every row owned by a workspace. "Courses" in the workspace toolbar: draft a plan from this workspace's answers/sources (or a topic), edit it (rename, reorder, add/remove lessons and modules), approve it, then one background job writes the lessons sequentially with per-lesson progress, cancel and retry. A course freezes once lessons exist, so editing a plan can never silently discard written work; the API answers 409 instead.

Lessons are a typed block document (`heading`, `prose`, `example`, `callout`, `source`). A model that drifts on length loses a block, not the lesson, and every `source` quote is replaced with a verbatim passage when it is not exact. The reader renders the blocks, marks completion per workspace, routes to the next lesson and closes the course when every lesson is done.

**Lesson-derived video:** the same renderer now accepts `lesson_id`, so "Make a video from this lesson" uses the lesson's own blocks as its only source; the asset records `lesson_id` and `course_id`. In-video questioning is unchanged and still creates nodes inside the same workspace.

Plan drafting is time-bounded (120 s) and cancellable from the panel, showing elapsed seconds instead of a silent spinner; cancelling a lesson run aborts the model call and leaves the lesson pending rather than failed.

**Verified with a real local model:** Ollama wrote a 4-lesson plan in ~25 s and all 4 lessons in ~2.5 min (4/4 ready, zero failures), each quote verbatim from the workspace answer. Tests: `server/tests/courses.test.ts` (plan, approval, scoping, generation, completion, lesson video).

**Phase 3 — ingestion + retrieval: shipped.** Sources now include `.docx`, `.pptx`, `.epub` and HTML (extracted with a small in-repo ZIP reader, no new dependency), and every source is split into passages with exact character offsets. When Ollama has an embedding model (`nomic-embed-text` is the default, no paid API), passages are embedded locally; retrieval is brute-force cosine over one workspace's chunks. Without a model it degrades to keyword ranking and says so.

Retrieval replaced the fixed 9–12k char window in three places: course plans, per-lesson grounding (query = lesson title + objective) and answers grounded in a source. The Source Explorer gained a "Search inside sources" box that reports whether a result was semantic or keyword, plus per-source passage counts.

**Verified for real:** with `nomic-embed-text` installed, a mixed document (long unrelated filler + one biology paragraph) was chunked into 4 passages and the query "how chlorophyll absorbs light" returned **vector mode**, the right passage at cosine 0.817. **YouTube:** URL parsing and caption fetching are implemented, but YouTube now answers timed-text requests with empty bodies for local apps; the ingest fails with an actionable message ("open Show transcript and paste it") rather than storing an empty source.

**Phase 4 — podcast studio: shipped.** A completed answer or a ready lesson can become a two-speaker episode: the model writes 10–16 turns in 3–4 chapters, each chapter bound to a verbatim passage, and the local system voices (David asks, Zira explains) narrate it. Turns are normalised and concatenated with correct gaps, then encoded to a 96 kbps MP3 with a WebVTT transcript. The player seeks by chapter or by transcript line and can turn the line playing now into a grounded question in the same workspace.

**Verified for real:** a six-turn episode rendered through the real SAPI voices and ffmpeg to a **25.5 s MP3 (307 KB)** with two distinct voices, two chapters and six timed lines; the browser player was opened, chapter and transcript rows checked, and the "Ask" control measured as not clipped (21 px inside the panel). No console errors, no 5xx.

**Phase 5 — checkpoints: shipped.** A scene can carry one question. Playback pauses just before that chapter ends, the learner types an answer, and the server grades it against the stored expected answer (the client cannot supply the question, so it cannot grade itself). The verdict, score, feedback and the learner's answer are stored per workspace in `checkpoint_attempts`, and the checkpoint's concept goes into the same FSRS mastery queue as exams. Lessons carry one `check` block the reader renders inline.

**Verified with the real local model:** answered a lesson checkpoint in the browser with gemma/llama on Ollama; the card returned **Correct** with feedback, the attempt was stored, and `concept_mastery` recorded `times_reviewed = 1` with a future due date. No console errors.

**Phase 6 — evidence-backed lessons: shipped.** Lesson blocks are now attributed during generation: each block is matched against the retrieved passages and stores a citation only when at least two distinctive words are shared, with the **verbatim sentence** and exact character offsets. The reader shows "N of M blocks traced to a source" and a collapsible source note per block; the course panel reports totals and which sources were used. Video chapters built from a lesson inherit that lesson's citations.

**Verified with the real model:** two generated lessons over a real indexed source produced 7 citations across 9 teaching blocks; the reader's expanded note showed the real sentence and "characters 0–63", and the course summary read "7 of 9 blocks traced to a source · 2 unsourced". A repeated-citation penalty keeps five blocks from all pointing at one line.

**Backfill:** courses written before citations existed can be traced from the course panel without rewriting their prose. `POST /api/canvases/:id/citations/backfill` matches saved blocks against indexed passages, skips already-cited lessons unless forced, and reports `no_source` honestly. Verified in the browser on a seeded course: 0 of 4 blocks traced became **3 of 4 · 1 unsourced** with "Traced citations on 2 lessons".

**Phase 7 — recordings become sources: shipped.** A `.mp3/.m4a/.wav/.mp4/.webm/...` upload is extracted with ffmpeg, transcribed by an installed local Whisper CLI, stored as an `audio` source, then chunked and embedded like a document. The upload returns a `transcribe_media` job with normal progress, cancel and failure; Source Explorer lists in-flight recordings and shows the reason when one fails. Nothing is uploaded anywhere and no key is needed.

**Activated 2026-12-12:** openai-whisper (`base`) is installed locally. A spoken 10-second WAV went through the real upload route (`202`), produced a 119-character transcript with timestamps at 0 ms and 5,520 ms, and was stored as an indexed `audio` source with 1 chunk and 1 embedding, visible in Source Explorer. Processing took 38.6 s including first-run model load on CPU. No audio leaves the machine.

**Phase 8 — citations that point at a page: shipped.** PDFs keep a page map (`pages: [{page,start,end}]`, read from the page tree, not guessed), ingestion chunks per page, and every passage carries its page. A lesson citation now reads "Biology handout · page 12" with its exact character range, and **Open in source** opens the real passage in a drawer with surrounding text and the cited words highlighted (Esc closes).

**Verified in the browser:** seeded a PDF source with two pages plus a ready lesson, expanded the source note (showed "page 1" and characters 0–58), clicked **Open in source**, and measured the drawer: heading, "PDF · PAGE 1", "Page 1 · characters 0–58", and a `<mark>` containing the cited sentence. Real DB snapshot through migrations: 24 → 25 canvases (imported-sources row), 214 nodes unchanged, 0 FK violations, both new columns present.

**Phase 9 — lessons that explain themselves: shipped.** Each lesson has a **"Why this lesson · N of M"** panel built only from stored rows: its objective, the lesson it builds on (and whether that is complete), what it prepares, and the source pages its citations actually quote — or a plain "No source passage supports this lesson yet." A wrong or partly-right checkpoint adds **"Re-read the passage this came from"**, which opens that exact passage in the source viewer at its page.

**Verified in the browser:** a three-lesson course with one completed prerequisite and a page-2 citation produced "It comes after “Capturing light” in Light reactions", "It quotes “Biology handout” (page 2)", "Builds on: Capturing light (done)", "Next: A whole plant". The incorrect checkpoint showed "Not yet" plus the review link; clicking it opened the viewer at "PDF · page 2", characters 130–178, with "The Calvin cycle fixes carbon dioxide into sugar" highlighted. No console errors, no 5xx.

**Phase 10 — where to go after a miss: shipped.** A wrong or partly-right check now recommends the lesson that actually covers that concept. The scorer uses title/objective (double weight) and body text overlap, an exact concept phrase, a bonus when that lesson already checks the same concept, and a preference for earlier lessons. The learner's FSRS row decides the label: "New concept for you", "Reviewed 2× so far", or "Reviewed 2×; due for review". If no lesson covers it, the card says so and points back at the passage instead of inventing a destination.

**Verified in the browser:** a two-lesson course with a lapsed `chlorophyll` mastery row produced **"Revisit “Capturing light” · Light reactions"**, "It covers “chlorophyll” earlier in the course.", "Reviewed 2×; due for review." Clicking it opened "Capturing light" with its chlorophyll content. No console errors, no 5xx.

**Phase 11 — prerequisites that actually gate: shipped.** A lesson waits for the one before it: the API refuses to serve or complete a locked lesson (`403` with the blocking lesson named), and the course list shows it disabled with **"Open anyway"**. The override writes `lesson_progress.unlocked_at`, so it survives a reload; finishing a lesson opens the next one for real. The first lesson is always open and completed lessons never re-lock.

**Verified in the browser:** a three-lesson course with no progress showed "The Calvin cycle" and "A whole plant" disabled with Open anyway links. Clicking Open anyway on the Calvin cycle opened it, and after a full page reload the Calvin cycle stayed open while "A whole plant" was still locked. Real DB snapshot through this migration: 25 canvases, 214 nodes unchanged, 0 FK violations, `unlocked_at` present.

**Phase 12 — citations with a clock: shipped.** Whisper transcripts keep real times: the ASR reads timed JSON (openai segments in seconds or whisper.cpp offsets in ms) and falls back to SRT cue times; plain text still works but stays untimed. A `time_map` (character range → start ms) is stored on the source, each passage carries `time_ms`, and citations from recordings read **"1:05"** instead of "passage 3". The source viewer says "Starts at 1:05 in the recording" with the exact character range.

**Verified in the browser:** an audio source with a 65-second second passage produced the citation line "Source · Lecture 3 — photosynthesis · 1:05"; opening it showed "Starts at 1:05 in the recording · characters 64–112" with the cited sentence highlighted. Real DB snapshot through the migration: 25 canvases, 214 nodes, 0 FK violations, `time_map` and `time_ms` present.

**Phase 13 — a shorter explanation on demand: shipped.** A missed check offers **"Explain this again, shorter"**. A `write_remedial` job retrieves the workspace's own passages for that concept, writes 3–5 blocks (heading plus prose/example/callout, never quizzes), and refuses to save anything invisible to the sources: if no block can be traced, it retries once with a stricter "quote the passage" instruction, then fails honestly. Saved explanations live in `remedial_lessons` (workspace-scoped, canonical concept key), so they are reused instead of regenerated, and are rendered inline with `[page N]` / `[mm:ss]` links that open the source viewer.

**Verified with the real local model:** `CANVAS_PREFER_OPENROUTER=false`, Ollama `gemma3:4b`: the job **succeeded**, produced 5 blocks citing *"Chlorophyll inside the chloroplast absorbs red and blue light."* (passage 1). In the browser, a saved explanation rendered as "EXPLAINED AGAIN · FROM YOUR SOURCES" with heading, prose, callout, and a `[page 1]` link that opened the viewer at "Page 1 · characters 0–58". Real DB snapshot: 25 canvases, 214 nodes, 0 FK violations, `remedial_lessons` present.

**Phase 14 — the gate now asks for understanding: shipped.** Finishing a lesson is no longer enough when it tested something. The next lesson unlocks only when every checkpoint concept on the previous lesson has a latest answer of correct or partial, read from that workspace's own attempts. A blocked lesson says exactly what is missing: "Answer the 'chlorophyll' checkpoint on 'Capturing light' first, or open anyway." Courses without checkpoints still open on completion, so nothing got stricter by accident, and Open anyway remains.

**Verified in the browser:** a completed first lesson with one incorrect `chlorophyll` attempt left "The Calvin cycle" disabled, with the title "Answer the “chlorophyll” checkpoint on “Capturing light” first, or open anyway" and an Open anyway link. Tests assert the 403 message, the reason/missing concepts, and that a corrected attempt unlocks it.

**Phase 15 — prerequisites that are a set, not a chain: shipped.** A lesson can now wait on more than the lesson before it: the immediate predecessor plus any earlier lesson whose objective shares at least two distinctive words (up to three prerequisites). Every unsatisfied prerequisite is reported, not just the first, so the UI says "Requires 'The Calvin cycle' finished and 'Capturing light' finished, or open anyway." The set is derived when a plan is created or edited; older courses fall back to the previous lesson until they are re-saved.

**Verified in the browser:** a three-lesson course where the last lesson's objective reused the first lesson's words showed exactly that two-item requirement on the disabled lesson. Tests assert the derived ids, that finishing only the second lesson still leaves the third locked, and that the 403 names the outstanding first lesson.

**Next in order:** activate Whisper with a real lecture (the roadmap item you wanted for last).

---

## 1. What Ponder already does better than Wondering

1. **A real thinking surface.** A branching conversation graph with term-level drill-down, why-chains, concept links, per-workspace viewport memory, culling and undo — not a chat pane beside a lesson.
2. **Grounding you can audit.** Per-answer provenance (sourced with a verbatim quote / added context / uncertain) plus a Source Explorer. Wondering publishes no citation mechanism.
3. **Deterministic, manipulable visuals.** 7 numerically tested simulations, Mermaid, charts, tables, timelines — versus static lesson visuals.
4. **Sovereignty.** SQLite on disk, Ollama, user-owned keys, no accounts, no telemetry, loopback-only API, validated local backups, full JSON export. Wondering is account-based, cloud-only, online-only.
5. **Extensible, inspectable AI architecture.** Every stage is a named, schema-validated function with failover and honest failure states — behaviour can be changed without reverse-engineering a black box.
6. **Search across everything** (Wondering only has per-course saved items) and a workspace-scoped Evidence Board.

## 2. The ten biggest Wondering capabilities missing from Ponder

1. Course object with an **editable plan** (modules → ordered lessons → objectives).
2. **Bite-sized lesson content** and a reader with completion and resume.
3. **Per-lesson podcast** (multi-voice audio, on demand, stored).
4. **Per-lesson narrated video** (on demand, with captions).
5. **Interactive playback** (select inside video/audio → ask about that moment).
6. **Spoken learning** (Live Challenge quiz, Live Tutor conversation).
7. **Ingestion breadth**: DOCX/PPTX, YouTube captions, podcast transcripts, photos/OCR, 50 MB PDFs, multi-source collections.
8. **Asynchronous media generation** with progress and a "ready" notification.
9. **A complete daily learning loop** (lesson → practice → global review → resume).
10. **An agent surface** (Wondy/MCP) that can create lessons and media from learning state.

## 3. The ten highest-impact enhancements for Ponder

| # | Enhancement | Priority | Why it matters |
|---|---|---|---|
| 1 | **Workspace isolation hardening** (7 verified leaks) | P0 | The product's stated invariant is currently false in 7 places |
| 2 | **Job + media foundation** (jobs, assets, files, cancel/retry) | P0 | Prerequisite for every media feature; fixes silent fire-and-forget work |
| 3 | **Course model + plan approval** | P0 | Turns curiosity into a finishable curriculum |
| 4 | **Canonical lesson + reader + progress** | P0 | The surface where learning happens; source of truth for audio/video |
| 5 | **Chunked retrieval + ingestion breadth** | P0 | 9k-char truncation makes real sources unusable |
| 6 | **Podcast studio** (local TTS, chapters, transcript, download) | P0 | Cheapest true media parity; validates the media stack |
| 7 | **Video v1** (deterministic scenes + narration + captions + chapters) | P0 | The flagship missing capability, built honestly |
| 8 | **Evidence-backed lessons** (block-level citations) | P1 | The one thing Wondering structurally cannot copy |
| 9 | **Curriculum intelligence** (prerequisites, objective mastery, next-best) | P1 | Personalization that is inspectable |
| 10 | **Spoken recall + server-graded exams** | P1 | Better retention signal, reuses existing grader/FSRS |

## 4. Improve rather than rebuild

- `learning_paths` → **courses/modules/lessons** (extend, do not add a parallel concept).
- `/api/knowledge-graph` → **workspace-scoped concept graph** (keep the visual; change the data source).
- Source Explorer → **collections** (add adapters and chunks; keep provenance).
- Exam/Practice/Recall → **one item renderer**, server-side free-text grading.
- Learning Path + Thinking Map panels → **one "structure" panel with two tabs**.
- Evidence Board → persist in `app_state` (exportable), keep the UI.
- Keep untouched: SSE answer pipeline, visual/simulation system, FSRS, artifacts, backups, model router, canvas.

## 5. What would make Ponder significantly better than Wondering

**Depth with a loop.** A learner should be able to drop a long source, approve an editable plan, then read, listen to, watch, simulate, cite, practise and remember it — entirely inside one workspace, offline, with files they own. Concretely: (a) every lesson block cites a page/timestamp; (b) scenes can be simulations they drive; (c) the next lesson is chosen by prerequisite + weakest objective and can explain why; (d) audio/video are local mp4/mp3/srt files; (e) no account, no cloud, no telemetry. Wondering cannot follow on any of those five without abandoning its architecture.

## 6. Major technical risks

1. **Isolation regressions** — every new table/route multiplies the surface. Mitigation: schema-level `canvas_id NOT NULL`, ownership helpers, a 40+ assertion isolation suite as a merge gate.
2. **Local media rendering performance** (CPU-only machines) — mitigate with deterministic scenes, ≤8 scenes, 720p default, a mandatory 60-second spike before committing the video estimate, and a documented fallback.
3. **TTS/ASR licensing and packaging** — default to Piper (MIT)/Kokoro (Apache-2.0); no Coqui XTTS default; cloud voices opt-in only.
4. **Long-document quality** — chunking + retrieval must land before course generation is promised on books; otherwise the product will silently ignore most of a source.
5. **Model quality on free/local models** for structured lessons — keep JSON repair, per-lesson retry, and honest partial states.
6. **Scope creep into an LMS** — cohorts, certificates, public libraries and social streaks must stay rejected.
7. **Storage growth** from media — per-workspace usage display, cleanup, portable export.

## 7. Implementation complexity

| Area | Complexity | Notes |
|---|---|---|
| Isolation + tests | Medium | ~1.5 weeks; one migration, 67 routes, new test suite |
| Jobs + media store | Medium | ~2 weeks; SQLite-backed worker, no new infra |
| Courses + lessons | High | ~4–5 weeks; new schema, generators, reader |
| Ingestion + retrieval | High | ~3 weeks for PDF/DOCX/PPTX/EPUB/YouTube + embeddings |
| Podcast | Medium-High | ~2 weeks; TTS integration + ffmpeg |
| Video v1 | Very High | ~4 weeks; renderer, captions, chapters, per-scene retry |
| P1 differentiation (7 epics) | High | ~14–20 weeks |

Overall: **P0 ≈ 14–18 weeks**, P1 ≈ 14–20 weeks, P2 ≈ 10–14 weeks for one senior engineer on the existing stack. The video pipeline is the least predictable item and is gated behind a spike.

## 8. What to build first, and why

1. **Isolation hardening.** It is a product invariant, not a feature; deferring it means every new capability inherits the defect.
2. **Job + media foundation.** Without it, audio and video become bespoke and fragile, and the current fire-and-forget routes keep failing silently.
3. **Course + lesson (with plan approval).** This is the parity gap that converts Ponder from a brilliant question-answering canvas into a learning product.
4. **Retrieval + ingestion breadth.** Courses built on 6 pages of a 300-page book are a credibility risk.
5. **Podcast, then video v1.** Podcast exercises the whole media stack cheaply; video then reuses TTS, captions, jobs and storage. Video is built from deterministic scenes so it stays honest, local and reproducible.

Do not start with video because it is the most visible gap — it has the worst dependency profile. Do not start with the agent: it multiplies every unfinished surface.

---

## Open decisions requiring your approval

1. **Course scope:** is a course allowed to coexist with free-form canvas exploration indefinitely (recommended), or should the canvas eventually be framed as "the thinking side of a course"?
2. **Media rendering:** is a locally rendered MP4 with deterministic scenes + TTS acceptable as "video", or is generative/cinematic video a hard requirement (very different cost/complexity)?
3. **TTS:** approve shipping local Piper/Kokoro voices by default, with cloud voices as an optional user-key upgrade?
4. **Isolation surface:** should Library/Review/Graph default to "This workspace" (recommended) or remain global with a filter?
5. **Video interactivity:** decided — **required in v1** (select a caption/scene → grounded Ask in the same workspace; checkpoint questions pause playback and write mastery).

Approval of the findings and these five decisions is the gate before any implementation task in `08` begins.
