# 05 — Prioritized Enhancement Roadmap

**Rule of the roadmap:** P0 items are gated in the order below. An item starts only when its predecessor's acceptance criteria pass, because every later item depends on the same three foundations (isolation, jobs/media, canonical lesson).

**Effort scale:** S ≤ 1 week · M 2–3 weeks · L 4–6 weeks · XL > 6 weeks (single senior engineer, existing stack, no new infra).

---

## P0 — Essential competitive parity

### P0.1 — Workspace isolation hardening — **SHIPPED 2026-12-12**
| Field | Detail |
|---|---|
| Existing status | 3 — partial at audit; **implemented**: composite mastery key, NOT NULL ownership, scoped routes, 18-test isolation suite |
| Competitor capability | None (Wondering is globally scoped) — this is a Ponder constraint, not parity |
| Proposed solution | Scope every derived/global surface to `canvas_id`; migrate `concept_mastery` to composite `(canvas_id, concept_key)`; make `canvas_id` NOT NULL on cards/materials/attempts; validate `parent_id`, `node_id`, `material_id`, `artifact_id`, media and job ownership on every route; make global features explicit (`/api/search?scope=all`, confirm dialog) |
| User value | A workspace can never bleed into another; the product's core promise becomes testable |
| Workspace impact | Enforces the constraint end-to-end; no cross-workspace sharing except explicit export |
| Dependencies | Migration 00x; `db/learningRepos.ts`; 14 routes |
| Frontend | Workspace filter in Library/Review/Sources/Graph; "search all workspaces" becomes an explicit toggle; delete-course scoping |
| Backend | Migration, repository signatures, ownership guards, one shared `assertOwned(canvasId, ids)` helper |
| AI requirements | None (but every future AI write must pass `canvas_id`) |
| Complexity | M |
| Acceptance criteria | Isolation suite green: A cannot read B's graph, nodes, cards, materials, mastery, artifacts, media, jobs; practice/answer rejects a foreign node; parent_id from another canvas → 400; same concept name in A and B produces two independent FSRS rows |

### P0.2 — Job and media foundation — **SHIPPED 2026-12-12**
| Field | Detail |
|---|---|
| Existing status | 5 at audit; **implemented**: `generation_jobs` + `media_assets`, worker with progress/cancel/retry/recovery, Range streaming, 14 tests. No renderer registered yet |
| Competitor capability | Implicit asynchronous media generation with a "ready" notification |
| Proposed solution | `generation_jobs` + `media_assets`; single in-process worker; SSE progress + `GET /api/jobs/:id`; cancel/retry; files under `data/media/<canvasId>/`; `GET /api/media/:id` with ownership; cascade cleanup |
| User value | Long generation no longer freezes or dies silently; progress and cancel are visible; media is downloadable and portable |
| Workspace impact | Every job and asset carries `canvas_id`; paths namespaced by workspace |
| Dependencies | P0.1 |
| Frontend | `JobStatus` component (progress, cancel, retry), media player shell, upload size/type errors |
| Backend | Tables, worker loop, handlers registry, static media route with range support, cleanup on canvas delete |
| AI requirements | None |
| Complexity | M |
| Acceptance criteria | A 5-minute job survives page reload; progress increments; cancel stops work within 2 s; restart resumes or fails cleanly with a retry; media bytes are served only to their workspace; canvas delete removes files |

### P0.3 — Course model and plan approval — **SHIPPED 2026-12-12**
| Field | Detail |
|---|---|
| Existing status | **Implemented**: `courses` → `course_modules` → `lessons` (+`lesson_progress`), all `canvas_id NOT NULL` with cascade; plan generator → editable plan → approve; one job writes every pending lesson sequentially; per-lesson retry; a course is frozen once any lesson exists (409 instead of silent loss of work). Plan editing supports rename, objective edit, reorder, add/remove lesson and module (no drag; explicit up/down buttons). |
| Competitor capability | Editable course plan (name, goal, sections, ordered 3-min lessons) reviewed before content generation |
| Proposed solution | `courses` → `modules` → `lessons` scoped to `canvas_id`; plan generator emits objectives, prerequisites, length and source anchors; plan editor (reorder, rename, split/merge, drop, add from canvas node); approve → generate |
| User value | The learner shapes the curriculum before paying the generation cost; the course becomes a durable object |
| Workspace impact | Courses exist only inside their workspace; Home lists all workspaces' courses as launchers only |
| Dependencies | P0.1, P0.2 |
| Frontend | `CoursePanel` (list / plan / course / lesson) + `PlanEditor` + `LessonReader`; generation progress, cancel, retry and honest failed states |
| Backend | Schema + repo, plan generation prompt, approve/generate endpoint, progress endpoint |
| AI requirements | Quality role, structured JSON with repair; grounding via retrieved chunks |
| Complexity | L (shipped) |
| Acceptance criteria | Met: plan round-trips edits; approval creates N lessons with objectives; abandoning the plan creates nothing; several courses coexist in one workspace; the structure is locked once lessons exist. Tests: `server/tests/courses.test.ts` (5). |

### P0.4 — Lesson document, reader, progress — **SHIPPED 2026-12-12 (v1)**
| Field | Detail |
|---|---|
| Existing status | **Implemented**: `lessons.content` is a typed block list (`heading`, `prose`, `example`, `callout`, `source`); invalid model blocks are trimmed or dropped instead of losing the lesson; every `source` quote is re-grounded to a verbatim passage; reader renders blocks, marks completion and routes to the next lesson. Not yet: `diagram`/`chart`/`simulation`/`check` blocks, prerequisites, jump-ahead setting. |
| Competitor capability | Visual 3-minute lesson read/listen/watch, ends with practice, unlocks the next |
| Proposed solution | Canonical `lessons.content` block JSON (`prose`, `heading`, `diagram`, `chart`, `simulation`, `callout`, `example`, `check`, `source`); reader with per-block rendering; completion (read-to-end + practice pass); resume; next-lesson routing |
| User value | A real learning surface instead of a Q&A stream; progress is visible |
| Workspace impact | Lessons belong to a course in one workspace; blocks retain `node_id`/`chunk_id` links |
| Dependencies | P0.3, existing visual renderer |
| Frontend | Reader, progress rail, "continue" affordance, block renderer reuse, responsive single-column |
| Backend | Lesson generation handler, content schema validation, progress endpoints |
| AI requirements | Quality role; one call per lesson (resumable per lesson) |
| Complexity | L |
| Acceptance criteria | Met for v1: a 4-lesson course generated in the background from a real answer (Ollama, 4/4 ready); block types render; completion persists per workspace and closes the course when all lessons are done; a quote is never invented (paraphrases are replaced with real text). Remaining: prerequisites, unlock gating, diagram/check blocks. Tests: `courses.test.ts` plus `videoScript.test.ts` grounding cases. |

### P0.5 — Ingestion breadth and true retrieval — **SHIPPED 2026-12-12 (v1)**
| Field | Detail |
|---|---|
| Existing status | **Implemented**: DOCX, PPTX, EPUB and HTML adapters (own ZIP reader, no new dependency), chunking with exact character offsets, `material_chunks` rows, optional local embeddings (`nomic-embed-text` via Ollama, `/api/embed` with `/api/embeddings` fallback), and scoped retrieval used by course plans, lesson writing and grounded answers. YouTube: URL parsing, caption discovery and timed-text fetching exist, but YouTube now returns empty captions to non-browser clients; the error tells the learner to paste “Show transcript”, so no empty source is ever stored. Audio/video ASR shipped separately (see P1.8); per-page PDF locators and the citation jump shipped in P1.3; still open: multi-file drop and timestamp locators for audio. |
| Competitor capability | PDF 50 MB, article, YouTube captions, Apple Podcasts transcript, photos, book title, multiple sources |
| Proposed solution | Adapters: DOCX (mammoth), PPTX (slide text + notes), EPUB, YouTube captions (yt-dlp/innertube), plain audio via optional local ASR; collections per workspace; page/slide/timestamp locators; chunking + local embeddings + top-k retrieval per lesson |
| User value | "Turn this into a course" actually works on real material, with citations that point to page/time |
| Workspace impact | `source_chunks.canvas_id`; retrieval always filtered by workspace |
| Dependencies | P0.2 (long extraction as a job), P0.1 |
| Frontend | Search-inside-sources box in Source Explorer (shows semantic vs keyword and says why), per-source passage count and indexing state, upload dialog accepts the new formats |
| Backend | `ingest/extract.ts`, `ingest/zip.ts`, `ingest/youtube.ts`, `ingest/chunk.ts`, `embeddings/ollama.ts`, `db/chunkRepos.ts`, `retrieval/retrieve.ts`, `jobs/ingestJob.ts`, `material_chunks` |
| AI requirements | Embedding model (Ollama `nomic-embed-text` default; `transformers.js` fallback); no paid API required |
| Complexity | L |
| Acceptance criteria | Partly met: retrieval reaches content beyond the old 12k window (verified with a long filler document: vector search picked the one relevant passage at cosine 0.82); blocked sources fail with an actionable message; no chunk from another workspace is retrievable (test asserts a 404 and an empty result). Remaining: per-block citation UI (P1.3), page/timestamp locators, YouTube transcripts when YouTube allows them. Tests: `ingest.test.ts` (11), `retrieval.test.ts` (7). |

### P1.8 — Recordings as sources (local ASR) — **SHIPPED 2026-12-12 (v1)**
| Field | Detail |
|---|---|
| What it does | Upload `.mp3/.m4a/.wav/.ogg/.flac/.mp4/.webm/.mov/.mkv` in the source dialog. The server extracts the audio track with ffmpeg, transcribes it with an installed local Whisper CLI, inserts the transcript as an `audio` source, then chunks and embeds it like any document. From then on retrieval, citations, course generation and checkpoints work with no separate path. |
| Providers | `whisper` (openai-whisper Python CLI) and `whisper-cli`/`whisper-cpp`; `CANVAS_WHISPER_BIN`, `CANVAS_WHISPER_MODEL`, `CANVAS_WHISPER_LANG` override detection. No cloud, no key, nothing uploaded. |
| Behaviour | Upload returns `202` with a `transcribe_media` job; progress, cancel and failure are the normal job surfaces. A failed transcription stores nothing and deletes the staging file. On a machine with no Whisper the job fails with install instructions. |
| UI | Source dialog accepts recordings and says they are transcribed locally; Source Explorer lists in-flight recordings with progress, and a failed one shows the reason. |
| Limits | No speaker labels, no word timestamps, 60 MB / roughly 60 minutes per file. The default model is `base`; set `CANVAS_WHISPER_MODEL=small` for better accuracy at roughly 3x the CPU time. A 10-second clip took 38.6 s including first-run model load on this CPU-only machine. |
| Tests | `transcribe.test.ts` (5): 202 + queued job, transcript stored as an indexed source, retrieval finds it, workspace scoping, failure stores nothing, text uploads unchanged. Activation verified on 2026-12-12: openai-whisper (`base`) installed, a spoken 10 s WAV transcribed to 119 characters with a two-segment time map (0 ms and 5,520 ms), stored as an `audio` source with 1 chunk and 1 embedding, and listed in Source Explorer. |

### P0.6 — Podcast studio (lesson audio) — **SHIPPED 2026-12-12 (v1)**
| Field | Detail |
|---|---|
| Existing status | **Implemented**: two-speaker script grounded in one answer or ready lesson (10–16 turns, 3–4 chapters, a verbatim passage per chapter), local SAPI voices (host/guest), per-turn MP3 assembly with measured timings, MP3 + WebVTT transcript stored as `media_assets(kind='podcast')`, player with chapters, transcript seek and "ask about this moment". Not yet: downloadable lesson/course card button outside the studio, playback speed control, word-level transcript sync, Kokoro/Piper voices (adapter slot ready). |
| Competitor capability | Per-lesson podcast episode, on demand, "talk to the podcast" |
| Proposed solution | Two-speaker script grounded in the lesson (teacher/curious learner), per-speaker voices, local TTS (Kokoro ONNX or Piper), ffmpeg mix to mp3, chapters per section, transcript, player with seek + speed, download |
| User value | Learning during a commute; the cheapest true media feature |
| Workspace impact | `media_assets(canvas_id, kind='podcast')`; playable only in its workspace; export includes files on request |
| Dependencies | P0.2, P0.4, TTS binary/model shipping story |
| Frontend | Podcast card on lesson + course, player, transcript sync, regenerate/cancel |
| Backend | `podcast` job handler, TTS adapter interface (local default, cloud opt-in), ffmpeg wrapper, chapter metadata |
| AI requirements | Script = quality role; TTS = local model (no LLM) |
| Complexity | M–L |
| Acceptance criteria | Met on this machine: a 6-turn probe rendered a 25.5 s MP3 (307 KB) with Microsoft David + Zira, 2 chapters and 6 timed lines; the job test renders 8 turns/3 chapters through real ffmpeg and asserts Range streaming, captions and grounded quotes. Cancel is checked between turns and inside ffmpeg. Remaining: a 3-minute episode has not been timed end-to-end; playback speed and word-level sync are not built. Tests: `podcast.test.ts` (4). |

### P0.7 — Educational video v1 — **SHIPPED 2026-12-12 (answer-derived)**
| Field | Detail |
|---|---|
| Existing status | **Implemented**: script → grounded quotes → local TTS → ffmpeg slides → MP4 + WebVTT + chapters, from one completed answer **or one ready lesson** (`lesson_id`); asset meta links back to `lesson_id`/`course_id`. Chapter quotes are always verbatim in the source (answer or lesson blocks). |
| Competitor capability | Narrated lesson video, generated on demand, interactive playback |
| Proposed solution | Script (5–8 scenes) → per-scene visual from the deterministic system (Mermaid/chart/simulation/frame), optional generated stills → per-scene TTS → frame renderer → ffmpeg MP4 720p/1080p → captions (.srt burned + sidecar) → chapter list → scene→source anchor. **In-video questioning is v1 scope:** selecting a caption/scene opens a grounded Ask in the same workspace; a checkpoint question pauses playback and writes to mastery |
| User value | The flagship missing capability, produced honestly from the learner's own lesson |
| Workspace impact | `media_assets(canvas_id, kind='video')`; render job scoped; no cloud upload |
| Dependencies | P0.2, P0.4, P0.6 (TTS + mix), ffmpeg, Chromium |
| Frontend | Video panel, scene thumbnails, chapter list, regenerate at higher quality, download |
| Backend | `video` job handler, Remotion render service (child process), caption generator, per-scene retry |
| AI requirements | Script/visual-choice = quality role; images optional (OpenRouter, user key); TTS local |
| Complexity | XL |
| Acceptance criteria | A 4-min video renders end-to-end without manual steps; 720p MP4 + SRT + chapters produced; a failed scene retries without re-rendering the whole video; captions match narration; render time and file size are reported; deterministic scenes needed no paid API; cancel deletes temp frames; **selecting a caption/scene creates a child node in the same workspace grounded in that scene's source chunk, and a checkpoint answer updates that workspace's mastery** |

---

## P1 — Advanced differentiation

### P1.1 — Interactive lessons (video + reader) — **SHIPPED 2026-12-12 (v1)**
Status 2 (remaining scope). The video half shipped first: transcript/chapter selection opens a grounded Ask on the active canvas as a child of the source answer. **Checkpoints now ship too**: each scene may carry a question, playback pauses just before that chapter ends, the learner answers in their own words, and grading is server-side against the stored expected answer (the client never supplies the question). Verdict, feedback and score are recorded in `checkpoint_attempts`, and the concept is scheduled with FSRS through the same mastery path as exams. Lessons carry one `check` block rendered inline by the reader with the same grading. Remaining: selection inside lesson blocks, scene → node jump for diagrams, "why this lesson" remediation. Tests: `checkpoints.test.ts` (6); the grader prompt was exercised against the real local model. Acceptance: selecting any transcript line creates a grounded child node (shipped); a checkpoint answer updates concept mastery (shipped); no navigation away from the workspace (shipped).

### P1.2 — Curriculum intelligence
Status 5. Lesson prerequisites, objective tags, mastery estimate per objective, next-best-lesson selection (prerequisite satisfied + weakest objective + spaced urgency), remedial lesson insertion, "why this lesson?" explanation. Depends P0.3/P0.4 + scoped mastery. Complexity XL. Acceptance: given a completed lesson with a failed objective, the scheduler proposes a remedial lesson before the next planned one and can explain the choice in one sentence; the plan is never mutated without approval.

### P1.3 — Evidence-backed lessons — **SHIPPED 2026-12-12 (v1)**
Status 2 (remaining scope). Lesson blocks are attributed at generation time: `attributeBlocks` matches each block's distinct words against the retrieved passages, requires at least two shared distinctive terms, and stores a `Citation` with material id/title, passage id, a **verbatim sentence**, and exact character offsets. Blocks with no support stay uncited. The reader shows "N of M blocks traced to a source" plus a collapsible source note per block; the course panel shows "7 of 9 blocks traced · 2 unsourced" with per-lesson counts and which sources were used. Video chapters inherit citations when the video is built from a lesson. Existing lessons can be traced without rewriting a word: `backfill_citations` matches their blocks against indexed passages, is idempotent, and reports `no_source` instead of inventing. **Page locators and the source viewer shipped 2026-12-12.** PDFs now keep a page map: the extractor walks the page tree, reads each page's content streams, and stores `pages: [{page,start,end}]` on the source. Ingestion chunks each page separately, so every passage carries its page; a citation therefore says **"page 12"** instead of "passage 4" and keeps the character range. The lesson reader's source note has an **Open in source** action: it opens the real passage in a drawer with ~900 characters of context and the cited words highlighted, escaping on Esc. Sources uploaded before this change have no page map and keep passage labels until re-uploaded; every reader fallback is explicit, never a guessed page. **Timestamp locators shipped 2026-12-12.** Whisper output is now read as timed JSON (openai `segments[].start` seconds or whisper.cpp `offsets.from`) with SRT as the fallback; plain `.txt` still works but carries no times. The transcript keeps a `time_map` (character range → start ms) on the source, every passage stores its `time_ms`, and citations use `[12:34]` labels when a recording has timings. The source viewer shows "Starts at 1:05 in the recording" alongside the exact character range. **Seek-to-timestamp playback shipped 2026-12-12.** A successful transcription now keeps the original recording (failed uploads still delete it), stores its path on the source, and serves it through `GET /api/materials/:id/audio` with byte-range support and workspace scoping. The source viewer renders an audio player and seeks to the citation's moment; a "Play from 1:05" button starts playback because browsers block autoplay. A new clause-narrowing test proves a block that shares terms with one sentence of a multi-sentence passage cites that sentence and its exact offsets, not the whole passage. Remaining: provenance classes beyond "cited/unsourced". Tests: `citations.test.ts` (8), `citationBackfill.test.ts` (5), `pageCitations.test.ts` (4), `timestamps.test.ts` (4), `transcribe.test.ts` (5, including range playback and cross-workspace refusal). Acceptance: a cited block can be opened at its real passage with page and character range (shipped); PDF pages and passages line up (shipped, verified through upload → ingest → citation); timestamps remain open.

### P1.2 — Curriculum intelligence — **SHIPPED 2026-12-12 (part 1: rationale)**
Status 2 (remaining scope). Every lesson now explains itself from stored rows only: position in the course, the lesson it builds on and whether that one is complete, what it prepares, and which source pages its citations actually quote. `buildLessonRationale` reads the course plan, `lesson_progress` and the lesson's existing citations — it never generates a reason, so it cannot invent a prerequisite or claim evidence that is not attached. A lesson with no citation is labelled **unsourced** instead of being described as evidence-backed. The reader shows this as a collapsible **"Why this lesson · 2 of 3"** panel with clickable prerequisite/next lessons. When a checkpoint is wrong (or partly right), **"Re-read the passage this came from"** opens the cited passage in the source viewer at its page, using the nearest preceding citation for that check. **Next-best-lesson remediation shipped 2026-12-12.** After a wrong or partly-right check, `planRemediation` scores every other lesson in the same course against the missed concept — token overlap with title/objective (weighted double) and body text, an exact concept phrase, a bonus when that lesson already has a checkpoint on the same concept, and a bonus for earlier lessons — and returns one target with a reason, its first cited passage, and the learner's real FSRS state (new / reviewing / lapsed). When nothing covers the concept it returns `target: null` and says so rather than suggesting a random lesson. The check card shows **"Where to go next"** with a one-click jump to that lesson. **Prerequisite gating shipped 2026-12-12 (v1).** A lesson is locked only when the lesson before it is unfinished and the learner has not opened it yet. `GET /api/lessons/:id` and `POST /lessons/:id/complete` both refuse a locked lesson with `403 {code:"locked", blocked_by}`, so the gate is enforced server-side rather than hidden in the UI. The course list shows the locked lesson disabled with **“Open anyway”**, which records `lesson_progress.unlocked_at` — the override survives a reload, and finishing or legitimately reading a lesson opens the next one. The first lesson is never locked, and completed lessons always stay open. **Remedial mini-lessons shipped 2026-12-12.** After a miss, the check card offers **"Explain this again, shorter"**. `write_remedial` retrieves this workspace's passages for the concept, asks the local model for 3–5 blocks (heading + prose/example/callout, no checks), and refuses to save unless at least one block is traceable to a real passage; it retries once with a stricter "quote the passage" instruction when paraphrase loses the overlap. The result is stored in `remedial_lessons` (canvas-scoped, reusable, canonical concept key), never in the course plan, and rendered inline with clickable `[page N]` / `[mm:ss]` citations that open the source viewer. **Mastery gating shipped 2026-12-12.** When the previous lesson has checkpoints, finishing it is no longer enough: each checkpoint concept needs a latest answer of `correct` or `partial`, read from that workspace's own `checkpoint_attempts`. A locked lesson reports `reason: "mastery"` plus the exact missing concepts, and the API message names them (“Answer the checkpoint on “Capturing light” correctly first (chlorophyll), or open this lesson anyway.”). Lessons whose prerequisite has no checks still unlock on completion, so courses without checks behave exactly as before. `Open anyway` still records the override. **Multi-step prerequisites shipped 2026-12-12.** Prerequisites are now a real set (`lesson_prerequisites`): the lesson before always counts, and any earlier lesson whose objective shares at least two distinctive words is added too (up to three). The access map checks every prerequisite, reports each unsatisfied one in `blockers`, and the message names all of them (“Requires “The Calvin cycle” finished and “Capturing light” finished, or open this lesson anyway.”). The set is rebuilt when a plan is created or edited; courses from before this change fall back to the single previous lesson until reopened, so nothing breaks. Remaining for P1.2: none — next items are in other phases. Tests: `curriculum.test.ts` (4), `remediation.test.ts` (4), `prerequisites.test.ts` (5), `remedials.test.ts` (5). Acceptance: a rationale names only real plan rows and real cited pages (shipped); a foreign workspace gets 404 (shipped); unlocking rules remain open.

### P1.4 — Workspace concept graph
Status **SHIPPED** (2026-12-12). `GET /api/canvases/:id/concept-graph[?course_id=&module_id=]` builds the graph on read from rows the user owns: lesson titles/objectives, source `concepts`, answer `key_terms` (title fallback for older answers) and `lesson_prerequisites`. Edges are `prerequisite` (stored table), `same_module` (consecutive lessons), `same_answer` and `same_source` (co-occurrence), each carrying the evidence rows that produced it. No table is written and no model is called, so the graph cannot invent a concept. The old `/api/knowledge-graph` route remains as a flat alias.

The page and the canvas panel share one view (`ConceptGraphView`): course and module selects, edge styles per kind, and an evidence panel listing the lesson, source or answer behind the selected concept plus its connections. Caps: 60 concepts, 140 edges, strongest evidence first (`truncated` flags the cut). Acceptance met: workspace A never shows workspace B's concepts (isolation suite), every node and edge has evidence, and filters drop dangling edges.

Limits: concept identity is lexical (`normalizeConcept`), not embedding-based, so synonyms stay separate; a course/module filter intentionally drops concepts that are only anchored in answers or sources; prerequisites are rebuilt only when a course plan is created or edited; sources uploaded before summary generation have no `concepts` rows to contribute.

### P1.5 — Spoken recall / live quiz
Status **SHIPPED** (2026-12-12). `POST /api/canvases/:id/recall-session` builds a five-question plan from completed answers ordered by review need (overdue first, then least reviewed, then title). Ponder speaks each prompt through the existing speech store; the learner answers out loud through Web Speech or types, and `POST /api/recall` grades it. A weak verdict inserts `easier`: a spare shorter answer, or a narrowed one-sentence prompt on the same concept when the workspace has no spare. The recap reports strong/partial/weak and updates the review schedule.

Recall now also writes scoped concept mastery for up to five key terms on the answered node (strong → good, partial → hard, weak → again), so the workspace review queue and concept graph follow what was demonstrated aloud. The UI degrades to typed answers when SpeechRecognition is missing, stops speech when the mic starts (no talking over the learner), and keeps the last verdict visible before advancing.

Acceptance met: a full round trip runs on local models with no cloud key (5 rounds, real grader, recap observed); a weak answer labels and inserts an easier follow-up; mastery rows are written (`concept_mastery` gained 11 rows over the test session); unsupported browsers show the typed-only note.

### P1.6 — Exam grading and mastery analytics
Status **SHIPPED** (2026-12-12). `POST /api/exam/grade` grades objective items deterministically and free-text items with `GRADE_SYSTEM`, returning correctness, partial credit (0.6), feedback, the concept label and the model answer as a rubric. The exam sheet grades before revealing, shows the rubric for short answers and scenarios, stores every answer in `exam_results` on submit, and reports total credit instead of calling ungraded answers "needs review".

`GET /api/canvases/:id/mastery-analytics` unions real attempts from practice, checkpoints and exams into: total accuracy, per-concept accuracy (lowercase canonical keys), retention at 7 and 30 days (later attempts measured from each concept's first attempt), six weekly accuracy buckets, and weak spots (2+ attempts, under 70%). `GET /api/canvases/:id/exam-results` returns stored answers so scores survive a reload. The new Progress page renders all of it with printed definitions and honest empty states.

Acceptance met: free-text grading returns feedback plus a rubric (tested against a stubbed grader and the live local model through the exam UI for objective items); submitted scores are readable from `exam-results` after the fact; analytics are scoped to the requested canvas and cover only stored attempts.

### P1.7 — Workspace agent with approval
Status **SHIPPED (v1, two safe actions)** (2026-12-12). `POST /api/canvases/:id/agent/plan` asks the local model for a typed plan against real completed-answer ids. The planner allowlist is `make_cards` and `save_to_library`; unknown ids, unsupported types and duplicate pairs are dropped, and an empty plan returns an honest note. `POST /api/canvases/:id/agent/execute` re-reads every node, rejects anything owned by another workspace, creates the rows and writes a log entry to `app_state` (`agent_log:<canvas>`). `POST /api/canvases/:id/agent/undo` deletes only the rows that entry created and marks it undone. `GET .../agent/log` returns the last 20 runs.

The Agent panel requires two explicit confirmations before any write: a plan checkbox per action, then a "I reviewed these actions" checkbox that enables "Confirm and run". Results show per-action status and an Undo button; history shows recent runs with the same undo.

Acceptance met for the shipped actions: nothing executes without the confirmation step; a node from another workspace is refused with 400 and nothing is written; undo returns card and library counts to zero and cannot be applied twice. `create_lesson`, `generate_podcast`, `generate_video`, `add_source` and `start_course` remain deliberately out of scope until their undo semantics (cancelling jobs, deleting media files, deleting generated lessons) are designed and tested.

---

## P2 — Long-term ecosystem

| ID | Feature | Status | What | Complexity | Acceptance |
|---|---|---|---|---|---|
| P2.1 | Portable course package | **SHIPPED** | `GET /api/courses/:id/package` streams one zip with `manifest.json` (plan, every lesson's typed content, status and objectives), the source rows its citations point at, and every media file whose `course_id` matches. Media metadata, chapters and transcripts travel with the files. `POST /api/course-packages/import` recreates the course in a target workspace, remaps citation `material_id`, lesson `lesson_id` and media lesson links to the new rows, and reuses sources that already exist. The Courses panel has Export on each course and Import package beside New course. | M | Met: a seeded course exported to a 700-byte zip and imported into a second workspace through the real UI (2 lessons, citation and media remapped). Duplicate titles are refused with a readable reason, sources with the same title and length are reused, and missing members are skipped rather than faked. Limits: 150 MB zip cap, store-only zip writer (no compression), no lesson progress or practice history in the package by design. |
| P2.2 | Learning analytics dashboard | **SHIPPED** | Local, per-workspace analytics: course completion, accuracy by objective, 7/30-day retention, median time to first correct answer, generated media usage, and six weekly accuracy buckets. `GET /api/canvases/:id/mastery-analytics` unions practice, checkpoint and exam attempts with course and media rows. The Progress page shows every card with printed definitions and exports the same numbers as CSV. | M | Met: all values come from stored rows, empty states say what is missing, CSV contains every page metric. Limits: retention needs genuinely old attempts; median time is 0 for concepts answered correctly on the first try; CSV is generated client-side. |
| P2.3 | Desktop/offline distribution | **SHIPPED (PWA route)** | A service worker caches the built shell plus every hashed asset it references, serves the cached shell for offline navigations, caches full media responses (`/api/media/*`, recording audio) for offline playback, and leaves Range requests to the network. An offline/preflight banner says what is missing: offline operation, or `ollama serve` plus a model pull when Ollama is unreachable and no OpenRouter key exists. The manifest already provided install metadata. | L | Met: after one online visit the app reloads with the network disabled (verified with Playwright offline mode), the banner explains the offline state, and Range media playback is intentionally online-only. Not shipped: a Tauri desktop binary. |
| P2.4 | Language + accessibility | **SHIPPED** | A per-workspace content language (15 languages) is stored in `app_state`, set from the Courses panel and appended to the generation prompts for course plans, lessons, video scripts and podcast scripts. Source quotations are explicitly exempt so citations stay verbatim. Both media pipelines already wrote WebVTT captions; players now expose the transcript and a `.vtt` download for videos and podcasts. The Courses dialog gained Escape-to-close and a labelled language selector. | M | Met: the language choice persists across reloads and is workspace-scoped. Keyboard and layout probes on Courses, Progress and Concept graph found zero nameless buttons, no horizontal overflow at 390 px, and 1 ms transitions under reduced motion. Limits: the interface itself stays English, checkpoint grading prompts are not language-forced, and media generated before captions existed has no `.vtt`. |
| P2.5 | Local agent bridge | **SHIPPED** | Off by default, opted in from the canvas More menu. Enabling issues one `pbr_…` token with explicit scopes (`read`, `course_create`); only its SHA-256 hash and a short prefix are stored. `/api/bridge/*` serves workspace counts, sources, one source's text, course list, one course, and `POST /courses` (optionally queueing generation) bound to that token's workspace. Loopback-only, 403/401/403 on bad origin, token or scope. Every authorised attempt is logged with method, path and final status. Disabling deletes the hash; rotating replaces it. | L | Met: a live run enabled the bridge in the panel, called `/api/bridge/workspace` with the issued token (200), saw the call in the log, disabled, and the same token then returned 401. Tests cover default-off, bad token, scope refusal, cross-workspace isolation, creation, logging, rotation and revocation. Limits: HTTP only (no MCP transport), logs keep no request bodies, and a token cannot be scoped to individual sources or courses. |

---

## Feature decisions summary

**Reuse:** SSE pipeline · visual system (incl. 7 simulations) · FSRS · provenance audit · artifacts · backups · model router · source summaries.
**Improve:** learning path → course · knowledge graph → scoped concept graph · exam grading · review filtering · source explorer → collections.
**Merge:** path + map panels; practice/recall/exam item renderer; one media player.
**Defer:** OCR, audio-file ingestion, cloud ASR, mobile apps, multi-language UI, generative-video scenes.
**Do not build:** cross-workspace graph/memory, accounts/cloud sync, public course library, friend streaks/XP leagues, certificates/cohorts, mock media, a second note system.

---

## Technical debt carried into the plan

1. Fire-and-forget route work → replaced by P0.2.
2. Base64 images in `nodes.visual` → move to `media_assets` during P0.2 (migrate, keep read compatibility).
3. Schema drift (`image` material kind unreachable, 12 vs 8 sections, client-side exam grading) → fix in the touching item.
4. Broken Docker compose paths (`docker/` missing) → fix when P2.3 lands.
5. Evidence Board in localStorage → move to `app_state` keyed `board:<canvasId>` in P0.1 so it exports and survives browser change.
6. No isolation tests → P0.1 deliverable.
7. Grounding truncation at 9k chars → P0.5.

## Architectural dependencies (critical path)

```
P0.1 isolation ─┬─> P0.2 jobs/media ─┬─> P0.6 podcast ──> P0.7 video ──> P1.1 interactive
                │                     │
                └─> P0.3 course ──────┴─> P0.4 lessons ──> P1.2 curriculum ──> P1.6 analytics
                                        │
P0.5 ingestion/retrieval ───────────────┴─> P1.3 evidence ──> P1.4 concept graph
```

Estimated sequence for one engineer: P0 ≈ 14–18 weeks, P1 ≈ 14–20 weeks, P2 ≈ 10–14 weeks. Media rendering quality (P0.7) is the largest single unknown and must be prototyped (one 60-second scene) before the full estimate is committed.
