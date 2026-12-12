# 06 — Technical Architecture Proposal

**Constraint:** extend the existing monolith. No rewrite, no new database engine, no cloud dependency, no accounts, no cross-workspace data flow. The current stack (Express + SQLite/Drizzle + React/Vite/zustand/React Flow) stays.

---

## 1. Existing architecture (verified)

```
React (Vite) ── /api (fetch, SSE) ──> Express ──> Drizzle ──> SQLite (WAL)
      │                                  │                        └── server/data/app.db
      ├── zustand canvas store           ├── ModelRouter ──> OpenRouter (text free / image)
      ├── TanStack Query                 │                └─> Ollama (local text)
      └── React Flow + Mermaid/Recharts  ├── pipeline (3 stages + 5 enhancements, SSE)
                                         ├── repos (canvas/node/library/path/practice/…)
                                         └── backup manager (snapshots + restore)
```

**Strengths to preserve:** schema-validated boundaries, SSE answer streaming with failover/watchdogs, honest failure states, pure tested modules, additive migrations, single-file portability.

**Structural limits:** no job/media layer; visuals inline in `nodes.visual`; no chunk store; no ownership enforcement on writes; global derived surfaces.

---

## 2. Target architecture (additive)

```
                                  ┌──────────────────────────────────────────┐
 React workspace                  │  Express API (all routes take canvas_id)  │
 ├── Canvas (THINK)               │                                          │
 ├── Course panel (LEARN) ◄───────┤  course service ── plan/lesson generator │
 ├── Media panel (CREATE) ◄───────┤  media service  ── podcast / video        │
 └── Practice/Review (MASTER)     │  retrieval      ── chunks + embeddings   │
                                  │  job service    ── queue + handlers       │
                                  └───────────────┬──────────────────────────┘
                                                  │
             ┌────────────────────────────────────┼──────────────────────────────┐
             ▼                                    ▼                              ▼
   SQLite (source of truth)              local worker (in-process)        filesystem
   courses/modules/lessons               claim job → run handler          data/media/<canvasId>/
   media_assets, generation_jobs         progress/cancel/retry            data/cache/frames/<jobId>/
   source_chunks, concept_*, mastery     emits SSE + persists
```

### 2.1 Job service

`generation_jobs` is the only way long work runs.

| Field | Purpose |
|---|---|
| `id, canvas_id, kind, target_id` | kind ∈ `extract_source`, `plan_course`, `generate_lesson`, `render_podcast`, `render_video`, `embed_source`, `import_package` |
| `state` | `queued｜running｜succeeded｜failed｜cancelled` |
| `progress` | 0–100, plus `stage` text |
| `payload` | JSON input (immutable) |
| `error` | safe message code, never a stack or key |
| `cancel_requested` | checked between steps and passed into ffmpeg/child process kill |
| `attempts`, `started_at`, `finished_at` | retry policy (max 2 automatic) |

**Worker:** one in-process loop (single user). Claim via `UPDATE … SET state='running' WHERE id=? AND state='queued'`. No Redis, no BullMQ. On boot: mark `running` → `failed` with `interrupted` so the UI offers Retry (replacing today's "orphaned answering node" heuristic for jobs; nodes keep their current behaviour).

**Progress surface:** `GET /api/jobs/:id` (poll 1 s) and `GET /api/jobs/stream?canvas_id=` (SSE). Both verify ownership.

**Cancellation:** cooperative flag + `AbortSignal` + `child.kill()`; temp artifacts are deleted.

### 2.2 Media service

- Files on disk: `data/media/<canvasId>/<assetId>.<ext>` (+ `.srt`, `.jpg` poster, `.json` chapters).
- `media_assets(id, canvas_id, course_id, lesson_id, kind, mime, bytes, duration_ms, path, meta, created_at)`.
- `GET /api/media/:id` and `/api/media/:id/stream` verify `canvas_id` before touching the filesystem; `Range` support for video seeking; `Content-Disposition` for downloads.
- Canvas delete → job cancel + directory removal. Orphan sweep on boot.
- Migrate legacy base64 pictures from `nodes.visual` into `media_assets(kind='image')` in a one-time job; keep the node field readable until all clients are updated.

### 2.3 Podcast pipeline

```
lesson (+ retrieval chunks) → podcast script JSON
  { title, chapters:[{heading, turns:[{speaker:"teacher"|"learner", text}]}], citations:[chunk_id] }
→ TTS per turn (local) → per-chapter wav → loudness normalize → concat → mp3 (ffmpeg)
→ transcript.json + chapters.json → media_assets
```

**TTS options (evaluated):**

| Option | License | Verdict |
|---|---|---|
| **Piper** (rhasspy/piper, ONNX voices) | MIT | **Default recommendation** — CPU-fast, many voices, fully offline |
| **Kokoro-82M** (ONNX) | Apache-2.0 | Strong quality, GPU helps; good second option |
| Coqui XTTS v2 | CPML (non-commercial weights) | Reject as default; licensing risk |
| espeak-ng | GPL | Fallback only, quality too low for a learning product |
| Cloud (OpenAI / ElevenLabs / Gemini TTS) | paid, user key | Opt-in "premium voice" path only; never required |

Two-speaker differentiation must come from **different voices**, not pitch-shifting one voice.

### 2.4 Video pipeline

```
lesson → video script JSON
  { style, width, height, fps, scenes:[{ id, seconds, narration, headline,
      visual:{kind:"diagram|chart|simulation|still", spec}, source_chunk_ids:[] }], chapters:[] }
→ per scene:
    narration → wav (TTS)
    visual → deterministic frame(s): Mermaid/chart/sim rendered to SVG → PNG (resvg/sharp),
             or still image (optional, OpenRouter)
    captions → .srt cues from narration timing (per-sentence, VAD-free duration estimate)
→ frames + audio → ffmpeg (fade, lower-third headline, burned captions)
→ mp4 (H.264 + AAC, 720p default, 1080p optional) + sidecar .srt + chapters.json
→ media_assets(kind='video')
```

**Renderer decision:** start with **SVG→PNG frames + ffmpeg** (no browser, no license question, deterministic, fast on CPU). Evaluate **Remotion** (React compositions, nicer typography/animation) only if frame-based output proves too limited — note Remotion requires a company licence above its free threshold, so it is not a default. Motion Canvas (MIT) is the fallback for animated scenes.

**Scene budget:** ≤8 scenes, ≤4 min, ≤30 MB output. Render target: ≤2× realtime at 720p on the reference machine; otherwise reduce to 5 scenes / 24 fps and report the trade-off.

**Captions/accessibility:** burned-in + sidecar `.srt` + transcript always. This is non-negotiable for a learning product.

### 2.5 Retrieval and embeddings

- `source_chunks(id, canvas_id, material_id, ord, page, start_ms, text, token_count, embedding BLOB, embedding_model)`.
- Chunking: 700–1000 tokens with 100-token overlap, respecting page/slide/timestamp boundaries.
- Embeddings: local only by default — Ollama `nomic-embed-text`, or `transformers.js` `all-MiniLM-L6-v2` (Apache-2.0) when Ollama is absent. Store `Float32Array` as a BLOB; keep the model id so a model change triggers re-embedding.
- Similarity: brute-force cosine in JS, restricted to `canvas_id` (≤50k chunks is milliseconds). `sqlite-vec` is an optional accelerator, not a requirement (better-sqlite3 extension loading adds deploy risk).
- Retrieval contract: `retrieve({canvasId, query, k, materialIds?})` — the **only** read path lesson generation may use. It must never be called without `canvasId`.
- Provenance: each lesson block stores `chunk_ids`; the reader renders the quote and `page` / `start_ms`.

### 2.6 AI provider and task routing

Add a generic **OpenAI-compatible provider** (`base_url`, `api_key`, `model`) so LM Studio, vLLM, NVIDIA NIM and Gemini's compat endpoint work without new adapters. Keep Ollama and OpenRouter as first-class.

| Task | Role | Default | Rationale |
|---|---|---|---|
| Answer / follow-ups | `fast` | free OpenRouter → Ollama | latency-critical (today's behaviour) |
| Titles, tags, follow-ups, gaps, provenance | `tiny`/`fast` | tiny local | cheap structured output |
| Course plan, lesson content | `quality` | OpenRouter best free → Ollama quality | long, structured, quality-sensitive |
| Podcast script | `quality` | same | tone + grounding |
| Video script | `quality` | same | scene planning |
| Embeddings | `embed` (new role) | local | must be offline |
| Images | `image` (new role) | OpenRouter (user key) | only paid path; optional |
| TTS | `tts` (new role) | local Piper/Kokoro | offline, license-clean |
| ASR | `asr` (new role) | browser SR or local whisper.cpp | optional |

Per-workspace overrides (optional): `app_state['ai:'+canvasId]` with role → {provider, model}. Precedence stays env > workspace > saved > default, resolved by an extended `modelConfig.ts` (pure and testable, as today). Never let a workspace override leak into another: the override key is read with the resolved canvas id.

---

## 3. Database proposal (migration sketch)

All new tables carry `canvas_id NOT NULL` and `ON DELETE CASCADE` from `canvases`.

```sql
-- workspace roots stay `canvases` (no rename, no fork)
ALTER TABLE concept_mastery RENAME TO concept_mastery_legacy;   -- then:
CREATE TABLE concept_mastery (
  canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  concept_key TEXT NOT NULL,
  review_state TEXT NOT NULL,
  due_at INTEGER NOT NULL,
  times_reviewed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (canvas_id, concept_key)
);

CREATE TABLE courses (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  source_id TEXT, title TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'beginner', time_budget TEXT,
  status TEXT NOT NULL DEFAULT 'draft',          -- draft|active|completed|archived
  plan_revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE course_modules (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL, course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  ord INTEGER NOT NULL, title TEXT NOT NULL, objective TEXT NOT NULL DEFAULT ''
);
CREATE TABLE lessons (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL, course_id TEXT NOT NULL, module_id TEXT NOT NULL,
  ord INTEGER NOT NULL, title TEXT NOT NULL, objective TEXT NOT NULL DEFAULT '',
  est_minutes INTEGER NOT NULL DEFAULT 3, content TEXT NOT NULL DEFAULT '{}',  -- LessonBlock[]
  status TEXT NOT NULL DEFAULT 'planned',        -- planned|generating|ready|failed
  source_chunk_ids TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE lesson_prerequisites (
  canvas_id TEXT NOT NULL, lesson_id TEXT NOT NULL, requires_lesson_id TEXT NOT NULL,
  PRIMARY KEY (lesson_id, requires_lesson_id)
);
CREATE TABLE lesson_progress (
  canvas_id TEXT NOT NULL, lesson_id TEXT NOT NULL, completed_at INTEGER,
  read_at INTEGER, practice_passed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (canvas_id, lesson_id)
);
CREATE TABLE media_assets (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  course_id TEXT, lesson_id TEXT, kind TEXT NOT NULL,       -- podcast|video|image|transcript
  mime TEXT NOT NULL, bytes INTEGER NOT NULL, duration_ms INTEGER,
  path TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL
);
CREATE TABLE generation_jobs (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, target_id TEXT, state TEXT NOT NULL DEFAULT 'queued',
  progress INTEGER NOT NULL DEFAULT 0, stage TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}', error TEXT, cancel_requested INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
  started_at INTEGER, finished_at INTEGER
);
CREATE TABLE source_chunks (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  material_id TEXT NOT NULL, ord INTEGER NOT NULL, page INTEGER, start_ms INTEGER,
  text TEXT NOT NULL, embedding BLOB, embedding_model TEXT
);
CREATE TABLE concept_nodes (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  label TEXT NOT NULL, objective TEXT, source_material_id TEXT, created_at INTEGER NOT NULL
);
CREATE TABLE concept_edges (
  id TEXT PRIMARY KEY, canvas_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL,
  kind TEXT NOT NULL, evidence TEXT NOT NULL DEFAULT ''
);
```

Hardening (same migration):
`knowledge_cards.canvas_id`, `practice_attempts.canvas_id`, `source_materials.canvas_id` → backfill then `NOT NULL`; add FKs where SQLite allows (rebuild table). Keep an explicit "unattached import" workspace (a real canvas named *Imported*) instead of `NULL` meaning global.

---

## 4. Workspace isolation contract

**Definition.** A request is workspace-scoped iff it carries exactly one `canvas_id`, and every row it reads/writes has that `canvas_id`.

**Enforcement, in order:**

1. **Schema:** `NOT NULL` + FK + composite PK where a natural key exists.
2. **Route helper:** `const ws = requireCanvas(req);` then `assertOwned(ws.id, {nodeId, materialId, courseId, lessonId, assetId, jobId})`. Throws 404 (not 403 — no existence oracle) on mismatch.
3. **Repository signatures:** no method that returns cross-workspace rows. `listAll()` only exists for export, named `exportAll()`.
4. **Prompt boundary:** the pipeline receives already-resolved context; it must not query by id. Retrieval takes `canvasId` as a required argument.
5. **Jobs:** `canvas_id` is in the job row and in every handler signature; handlers re-verify target ownership.
6. **Files:** path = `<canvasId>/<assetId>`; serving checks the row's `canvas_id`.
7. **Global features are explicit:** `/api/search?scope=all` and export are user-initiated; they never feed model context.

**Isolation test suite (must ship with P0.1, extended for every new table):**

- A/B fixture with identical concept names, materials, lessons and job kinds.
- Assert 404/empty for A reading B's graph, node, card, material, chunk, mastery, course, lesson, media, job, artifact, map.
- Assert `POST /api/nodes/ask` with a foreign `parent_id` → 400.
- Assert `POST /api/practice/answer` with a foreign `node_id` → 404.
- Assert retrieval for A never returns a B chunk, even when the query text is identical.
- Assert export is the only route returning rows from more than one workspace.
- Assert deleting A leaves B's rows and files untouched.

---

## 5. Error, progress and recovery model

| Situation | Behaviour |
|---|---|
| Model/provider down | Existing failover; job fails with `provider_unavailable` + retry |
| Job interrupted by restart | `failed(interrupted)`; retry from the last completed step |
| Partial media render | Temp dir keyed by job; cleanup on fail/cancel; no half file in `media_assets` |
| Disk full | Pre-flight free-space check (media needs `est_bytes`), fail before work |
| Embedding model changed | `embedding_model` mismatch → re-embed job per material |
| Lesson generation fails mid-course | Completed lessons stay; failed lesson is retryable; course never marked ready |
| User cancels | Abort broadcast to provider/ffmpeg; row `cancelled`; UI keeps prior asset |

---

## 6. Non-goals in this architecture

- No vector database server, no Redis, no message broker, no object storage.
- No multi-user/auth layer. If remote access is ever added, it must be a separate, explicit workstream with real auth — not a flag.
- No cloud sync, no telemetry, no hosted inference requirement.
- No schema change that breaks export/import v2; bump to v3 with a documented migration path and keep v1/v2 import (as today).

---

## 7. Local/open-source alternatives evaluated (summary)

| Need | Chosen default | Alternatives | Why |
|---|---|---|---|
| Long-form text extraction | `pdf-parse`-style + page offsets, `mammoth` (DOCX), PPTX XML reader, EPUB zip reader | `unstructured` (Python, heavy), Apache Tika (JVM) | Node-native, no sidecar service |
| Embeddings | Ollama `nomic-embed-text` / `all-MiniLM-L6-v2` | OpenAI embeddings (paid) | Offline, free, good enough for per-workspace retrieval |
| TTS | Piper / Kokoro ONNX | Coqui XTTS (licence), cloud TTS | License-clean, CPU-capable |
| ASR | Browser SpeechRecognition, `whisper.cpp` optional | Cloud STT | No account, no upload |
| Video render | SVG→PNG + ffmpeg | Remotion (licence above threshold), Motion Canvas (MIT) | Deterministic, no browser runtime, portable |
| Job queue | SQLite table + in-process worker | BullMQ/Redis, Temporal | Single user; zero infra |
| Media store | filesystem + DB metadata | S3/MinIO | Local-first; portable export |

Every choice above has an opt-in paid upgrade path, and none is required for the product to work.
