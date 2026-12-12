import express, { type Request, type Response } from "express";
import cors from "cors";
import type { Db } from "./db/client.js";

import { createDb } from "./db/client.js";
import { runMigrations } from "./db/migrate.js";
import { canvases, appState, learningPaths, thinkingMaps, nodes } from "./db/schema.js";
import { and, eq, desc, or, like, sql } from "drizzle-orm";
import path from "node:path";
import fs from "node:fs";
import { createReadStream } from "node:fs";
import { CanvasRepo, NodeRepo, LibraryRepo, rowToNode } from "./db/repos.js";
import { deriveCanvasTitle, planTitleRepair } from "./db/canvasTitles.js";
import { PathRepo, PracticeRepo, CardRepo, MaterialRepo, LinkRepo, ThinkingMapRepo, ArtifactRepo, ConceptMasteryRepo } from "./db/learningRepos.js";
import { StatsRepo } from "./db/stats.js";
import { FsrsScheduler } from "./review/fsrs.js";
import { ModelRouter } from "./llm/router.js";
import { PictureGenerationError } from "./llm/openrouter.js";
import { runPipeline, generatePicture, generateVisual } from "./pipeline/pipeline.js";
import { generateJsonLenient } from "./pipeline/llmJson.js";
import {
  PRACTICE_SYSTEM,
  practicePrompt,
  GRADE_SYSTEM,
  gradePrompt,
  CARD_SYSTEM,
  cardPrompt,
  PATH_SYSTEM,
  pathPrompt,
  MAP_SYSTEM,
  mapPrompt,
  CONNECTIONS_SYSTEM,
  connectionsPrompt,
  RECALL_SYSTEM,
  recallPrompt,
  ARTIFACT_SYSTEMS,
  artifactPrompt,
  RECAP_SYSTEM,
  recapPrompt,
} from "./pipeline/prompts.js";
import {
  AskRequest,
  NodeEntity,
  type AskEvent,
  type Position,
  LearningProfile,
  Exercise,
  DEFAULT_PROFILE,
  type LearningPath,
  type KnowledgeCard,
  type SourceMaterial,
  type MaterialSummary,
  type PracticeAttempt,
  type ThinkingMap,
  type MapBranch,
  ExamRequest,
  ExamSubmitRequest,
  ExamGradeRequest,
  AgentExecuteRequest,
  type AgentAction,
  type AgentResult,
  conceptKey,
  MaterialUploadInput,
  CreateVideoRequest,
  CreatePodcastRequest,
  GradeCheckpointRequest,
  type CheckpointSource,
  CoursePlan,
  CreateRemedialRequest,
  CreateCourseRequest,
  CoursePlanRequest,
  MAX_COURSE_LESSONS,
  CanvasSources,
  Artifact,
  ArtifactContent,
  BoardEntries,
  type BoardEntries as BoardEntriesType,
  OpenRouterPreferences,
  UpdateOpenRouterPreferences,
} from "@canvas-learn/shared";
import { z } from "zod";
import { extractPdfDocument } from "./util/pdfText.js";
import { createBackupManager } from "./backup.js";
import { IMPORTED_CANVAS_ID } from "./db/migrateScopedLearning.js";
import { JobRepo, MediaRepo, type MediaAsset } from "./db/jobRepos.js";
import { MediaStore } from "./media/store.js";
import { JobRunner } from "./jobs/runner.js";
import { registerVideoExplainJob, VIDEO_EXPLAIN_KIND } from "./jobs/videoJob.js";
import { registerPodcastJob, PODCAST_GENERATE_KIND } from "./jobs/podcastJob.js";
import { registerCitationBackfillJob, BACKFILL_CITATIONS_KIND } from "./jobs/citationsJob.js";
import { registerRemedialJob, REMEDIAL_JOB_KIND } from "./jobs/remedialJob.js";
import { RemedialRepo } from "./db/remedialRepo.js";
import { registerCourseJobs, COURSE_GENERATE_KIND, LESSON_GENERATE_KIND, buildCourseGrounding } from "./jobs/courseJob.js";
import { CourseRepo } from "./db/courseRepos.js";
import { COURSE_PLAN_SYSTEM, coursePlanPrompt, coursePlanLessonCount } from "./pipeline/courseContent.js";
import { ChunkRepo } from "./db/chunkRepos.js";
import { CheckpointRepo } from "./db/checkpointRepo.js";
import { ExamRepo } from "./db/examRepo.js";
import { AgentRepo } from "./db/agentRepo.js";
import { AnalyticsRepo } from "./db/analyticsRepo.js";
import { BridgeRepo, isLoopback, newBridgeToken, hashBridgeToken, tokenPrefix } from "./db/bridgeRepo.js";
import { CHECKPOINT_GRADE_SYSTEM, checkpointGradePrompt, normalizeGrade } from "./pipeline/checkpoints.js";
import { buildLessonRationale } from "./pipeline/rationale.js";
import { planRemediation } from "./pipeline/remediation.js";
import { buildConceptGraph } from "./pipeline/conceptGraph.js";
import { buildRecallSession } from "./pipeline/recallSession.js";
import { buildMasteryAnalytics } from "./pipeline/masteryAnalytics.js";
import { writeZip } from "./util/zipWrite.js";
import { readZip } from "./ingest/zip.js";
import { CoursePackageManifest, CoursePackageImport, MaterialKind, ContentLanguage, DEFAULT_CONTENT_LANGUAGE, languageDirective } from "@canvas-learn/shared";
import {
  BridgeEnableRequest,
  BridgeCourseRequest,
  BridgeConfigView,
  type BridgeScope,
} from "@canvas-learn/shared";
import { collectMaterialIds, planFromPackage, remapIds } from "./pipeline/coursePackage.js";
import { AGENT_SYSTEM, agentPrompt, normalizeAgentActions } from "./pipeline/agent.js";
import { defaultEmbedder, type Embedder } from "./embeddings/ollama.js";
import { retrieve, chunksToGrounding } from "./retrieval/retrieve.js";
import { registerIngestJob, INGEST_MATERIAL_KIND } from "./jobs/ingestJob.js";
import { registerTranscribeJob, TRANSCRIBE_MEDIA_KIND } from "./jobs/transcribeJob.js";
import { defaultAsr, type AsrProvider } from "./media/asr.js";
import { timeAt } from "./media/transcript.js";
import { docxToText, epubToText, extractorFor, htmlToText, looksBinary, pptxToText } from "./ingest/extract.js";
import { youtubeId, youtubeToText } from "./ingest/youtube.js";

/** Audio/video uploads are transcribed locally and stored as sources, not as media. */
const RECORDING_EXTS = new Set(["mp3", "m4a", "aac", "wav", "ogg", "oga", "opus", "flac", "mp4", "m4v", "webm", "mov", "mkv"]);

/** req.params with noUncheckedIndexedAccess handled. */
function p(req: Request, name: string): string {
  return req.params[name] as string;
}

/**
 * The workspace a scoped request belongs to. Reads `canvas_id` from the query
 * string or (for POST/PATCH bodies) the parsed body. Returns null when absent.
 */
function canvasIdParam(req: Request): string | null {
  const raw = req.query.canvas_id ?? (req.body as Record<string, unknown> | undefined)?.canvas_id;
  return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
}

function safeJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Saved model preferences shape (Settings → Models), validated defensively. */
function parseSavedModels(value: unknown): { fast: string | null; quality: string | null } | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const ok = (x: unknown) => x === null || (typeof x === "string" && x.length > 0 && x.length <= 120);
  if (ok(v.fast) && ok(v.quality)) return { fast: v.fast as string | null, quality: v.quality as string | null };
  return null;
}

function loadSavedModels(database: Db, router: ModelRouter): void {
  const row = database.select().from(appState).where(eq(appState.key, "models")).get();
  const saved = parseSavedModels(safeJson(row?.value));
  if (saved) router.setSavedModels(saved.fast, saved.quality);
}

function readOpenRouterPreferences(database: Db): OpenRouterPreferences {
  const row = database.select().from(appState).where(eq(appState.key, "openrouter")).get();
  const parsed = OpenRouterPreferences.safeParse(safeJson(row?.value) ?? {});
  return parsed.success ? parsed.data : { api_key: null, image_model: null, prefer_openrouter: null };
}

/** Load a canvas's stored personalization profile (defaults when unset). */
function makeProfileLoader(database: Db) {
  return (canvasId: string): LearningProfile => {
    const row = database.select().from(appState).where(eq(appState.key, `profile:${canvasId}`)).get();
    const parsed = row ? LearningProfile.safeParse(safeJson(row.value)) : null;
    return parsed?.success ? parsed.data : DEFAULT_PROFILE;
  };
}

/** Fetch a web page and extract readable text for study material (spec §12). */
async function fetchMaterialUrl(url: string): Promise<{ title: string; text: string }> {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (Ponder study material fetcher)" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1]!.trim().slice(0, 160) : "";
  return { title, text: htmlToText(html).slice(0, 200_000) };
}

export interface CreateAppOptions {
  /** Test/alternate embedding engine (defaults to local Ollama). */
  embedder?: Embedder;
  /** Test/alternate speech-to-text engine (defaults to a local Whisper CLI). */
  asr?: AsrProvider;
  /** Test/alternate narration engine for the video renderer. */
  tts?: import("./media/tts.js").TtsProvider;
  /** Test/alternate renderer (defaults to the ffmpeg slide renderer). */
  render?: (opts: Parameters<typeof import("./media/explainer.js").renderExplainer>[0]) => Promise<
    Awaited<ReturnType<typeof import("./media/explainer.js").renderExplainer>>
  >;
}

export function createApp(dbPath: string, options: CreateAppOptions = {}) {
  const ctx = createDb(dbPath);
  const { db } = ctx;
  runMigrations(ctx.sqlite);

  const canvasRepo = new CanvasRepo(db);
  const nodeRepo = new NodeRepo(db);
  const libraryRepo = new LibraryRepo(db);
  const pathRepo = new PathRepo(db);
  const practiceRepo = new PracticeRepo(db);
  const cardRepo = new CardRepo(db);
  const materialRepo = new MaterialRepo(db);
  const courseRepo = new CourseRepo(db);
  const remedialRepo = new RemedialRepo(db);
  const linkRepo = new LinkRepo(db);
  const mapRepo = new ThinkingMapRepo(db);
  const artifactRepo = new ArtifactRepo(db);
  const conceptMasteryRepo = new ConceptMasteryRepo(db);
  const statsRepo = new StatsRepo(db, practiceRepo, cardRepo, () => nodeRepo.countDue(Date.now()));
  const jobRepo = new JobRepo(db);
  const mediaRepo = new MediaRepo(db);
  const chunkRepo = new ChunkRepo(db);
  const checkpointRepo = new CheckpointRepo(db);
  const examRepo = new ExamRepo(db);
  const agentRepo = new AgentRepo(db);
  const analyticsRepo = new AnalyticsRepo(db);
  const uploadsDir = path.join(path.dirname(ctx.path), "uploads");
  fs.mkdirSync(uploadsDir, { recursive: true });
  const embedder = options.embedder ?? defaultEmbedder();
  const mediaStore = new MediaStore(
    process.env.CANVAS_MEDIA_DIR ?? path.join(path.dirname(ctx.path), "media"),
  );
  const jobs = new JobRunner(jobRepo, mediaStore);
  const recovered = jobs.recover();
  if (recovered.interrupted > 0) {
    console.log(`[jobs] marked ${recovered.interrupted} interrupted job(s) as failed`);
  }
  // Renderers register once the model router exists (see below).

  // ---- workspace ownership guards ------------------------------------------
  // Every workspace-scoped read/write goes through these. A foreign id is a 404,
  // never a silent cross-workspace read (and never a 403 that leaks existence).
  /** Resolve and validate `canvas_id`; writes the error response itself when invalid. */
  const scopedCanvas = (req: Request, res: Response): string | null => {
    const id = canvasIdParam(req);
    if (!id) {
      res.status(400).json({ error: "canvas_id is required — every request belongs to one workspace" });
      return null;
    }
    if (!canvasRepo.get(id)) {
      res.status(404).json({ error: "Canvas not found" });
      return null;
    }
    return id;
  };
  /** Validate the workspace named in the path, e.g. /api/canvases/:id/courses. */
  const pathCanvas = (req: Request, res: Response): string | null => {
    const id = p(req, "id");
    if (!id || !canvasRepo.get(id)) {
      res.status(404).json({ error: "Canvas not found" });
      return null;
    }
    return id;
  };
  /** A node id only counts when it lives in this workspace. */
  /** A prerequisite-locked lesson can be read or finished only after an explicit override. */
  const lessonLock = (canvasId: string, lesson: { id: string; course_id: string }) => {
    const access = courseRepo.accessFor(canvasId, lesson.course_id).find((a) => a.lesson_id === lesson.id);
    if (!access?.locked) return null;
    const needs = access.blockers
      .map((b) =>
        b.reason === "mastery"
          ? `a correct “${b.missing_concepts.join("”, “")}” answer on “${b.title}”`
          : `“${b.title}” finished`,
      )
      .join(" and ");
    return {
      error: `Requires ${needs || "the lesson before this one"}, or open this lesson anyway.`,
      code: "locked" as const,
      blocked_by: access.blocked_by,
      missing_concepts: access.missing_concepts,
      blockers: access.blockers,
    };
  };

  const ownedNode = (canvasId: string, nodeId: string | null | undefined): NodeEntity | undefined => {
    if (!nodeId) return undefined;
    const n = nodeRepo.get(nodeId);
    return n && n.canvas_id === canvasId ? n : undefined;
  };
  /** A source material only counts when it belongs to this workspace. */
  const ownedMaterial = (canvasId: string, materialId: string | null | undefined) => {
    if (!materialId) return undefined;
    const m = materialRepo.get(materialId);
    return m && m.canvas_id === canvasId ? m : undefined;
  };
  /** Chunk (and embed when possible) a source. Idempotent while one is in flight. */
  const queueIngest = (canvasId: string, materialId: string) => {
    const existing = jobRepo
      .listForCanvas(canvasId)
      .find(
        (j) =>
          j.kind === INGEST_MATERIAL_KIND &&
          (j.state === "queued" || j.state === "running") &&
          (j.payload as { material_id?: string } | null)?.material_id === materialId,
      );
    if (existing) return existing;
    return jobRepo.create({
      id: crypto.randomUUID(),
      canvas_id: canvasId,
      kind: INGEST_MATERIAL_KIND,
      target_id: materialId,
      payload: { material_id: materialId },
    });
  };
  /** One content language per workspace, stored in app_state like the profile. */
  const contentLanguage = (canvasId: string): ContentLanguage => {
    const row = db.select().from(appState).where(eq(appState.key, `language:${canvasId}`)).get();
    const parsed = row ? ContentLanguage.safeParse(safeJson(row.value)) : null;
    return parsed?.success ? parsed.data : DEFAULT_CONTENT_LANGUAGE;
  };

  // ---- Evidence Board: stored per workspace in app_state, exported with it ----
  const readBoard = (canvasId: string): BoardEntriesType => {
    const row = db.select().from(appState).where(eq(appState.key, `board:${canvasId}`)).get();
    const parsed = row ? BoardEntries.safeParse(safeJson(row.value)) : null;
    return parsed?.success ? parsed.data : [];
  };
  const saveBoard = (canvasId: string, entries: BoardEntriesType) => {
    const value = JSON.stringify(entries);
    db.insert(appState)
      .values({ key: `board:${canvasId}`, value })
      .onConflictDoUpdate({ target: appState.key, set: { value } })
      .run();
  };

  /**
   * Where imported records land when their file has no workspace (legacy v1/v2
   * exports). A real canvas, visible in the sidebar — never a hidden global bucket.
   */
  const importedCanvasId = (): string => {
    if (!canvasRepo.get(IMPORTED_CANVAS_ID)) {
      const now = Date.now();
      db.insert(canvases)
        .values({ id: IMPORTED_CANVAS_ID, title: "Imported sources", created_at: now, updated_at: now })
        .onConflictDoNothing()
        .run();
    }
    return IMPORTED_CANVAS_ID;
  };
  // Any node left "answering" by a previous process can never finish — surface it as failed so the user can Regenerate.
  nodeRepo.markOrphanedAsFailed();

  // Repair conversation titles left by test sessions ("E2E Water 2", "Smoke Test")
  // and untitled canvases that already have a real conversation. Titles are derived
  // from actual node content (stage-2 title, else cleaned question) — never invented.
  // Idempotent: a repaired title no longer matches the artifact rule.
  for (const c of canvasRepo.list()) {
    const nodesInOrder = nodeRepo.listByCanvas(c.id).sort((a, b) => a.created_at - b.created_at);
    const plan = planTitleRepair(c, nodesInOrder.map((n) => ({ title: n.title, question: n.question, status: n.status })));
    if (plan) {
      canvasRepo.rename(plan.id, plan.to);
      console.log(`[titles] "${plan.from}" → "${plan.to}" (canvas ${plan.id})`);
    }
  }
  const fsrs = new FsrsScheduler();
  const router = new ModelRouter();
  // Restore saved model preferences (Settings → Models) — the second rung of the
  // precedence ladder (env var > saved > documented default, see modelConfig.ts).
  loadSavedModels(db, router);
  router.setOpenRouterSettings(readOpenRouterPreferences(db));
  // Renderers register here; the worker starts after the app is built.
  registerVideoExplainJob(jobs, {
    router,
    nodes: nodeRepo,
    courses: courseRepo,
    media: mediaRepo,
    store: mediaStore,
    tts: options.tts,
    render: options.render,
  });
  registerPodcastJob(jobs, {
    router,
    nodes: nodeRepo,
    courses: courseRepo,
    media: mediaRepo,
    store: mediaStore,
    tts: options.tts,
  });
  registerCourseJobs(jobs, { router, courses: courseRepo, materials: materialRepo, nodes: nodeRepo, chunks: chunkRepo, embedder });
  registerCitationBackfillJob(jobs, { courses: courseRepo, chunks: chunkRepo, embedder });
  registerRemedialJob(jobs, { router, courses: courseRepo, chunks: chunkRepo, remedials: remedialRepo, embedder });
  registerIngestJob(jobs, { materials: materialRepo, chunks: chunkRepo, embedder });
  registerTranscribeJob(jobs, {
    materials: materialRepo,
    chunks: chunkRepo,
    asr: options.asr ?? defaultAsr(),
    embedder,
  });
  const profileOf = makeProfileLoader(db);
  // Local backup & restore (roadmap C): consistent snapshots in <data>/../backups
  // (i.e. server/backups/ for the default data dir). Optional scheduled local
  // snapshots via CANVAS_BACKUP_EVERY_HOURS=<n> (off by default).
  const backups = createBackupManager(() => ctx.sqlite, path.join(path.dirname(ctx.path), "..", "backups"), ctx.path);
  const backupHours = Number(process.env.CANVAS_BACKUP_EVERY_HOURS);
  if (Number.isFinite(backupHours) && backupHours > 0) backups.startScheduled(backupHours);

  const app = express();
  app.use(cors({ origin: true }));
  // Picture data is embedded in workspace exports. Allow image-bearing imports
  // through this parser before the small-body default used by other routes.
  app.use("/api/import", express.json({ limit: "64mb" }));
  // Recordings arrive base64 and are much larger than JSON bodies elsewhere.
  app.use("/api/materials/upload", express.json({ limit: "80mb" }));
  app.use("/api/course-packages/import", express.json({ limit: "160mb" }));
  app.use(express.json({ limit: "1mb" }));
  // API responses must never be cached — graphs change constantly.
  app.use("/api", (_req: Request, res: Response, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // ---------- health & config ----------
  app.get("/api/health", async (_req: Request, res: Response) => {
    const caps = await router.capabilities();
    res.json({ ok: true, ...caps });
  });

  // ---------- OpenRouter connection (write-only key; redacted reads) ----------
  app.get("/api/settings/openrouter", (_req: Request, res: Response) => {
    res.json(router.openRouterSettings());
  });

  app.put("/api/settings/openrouter", (req: Request, res: Response) => {
    const parsed = UpdateOpenRouterPreferences.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid OpenRouter settings", detail: parsed.error.flatten() });
    const next = { ...readOpenRouterPreferences(db), ...parsed.data };
    db.insert(appState)
      .values({ key: "openrouter", value: JSON.stringify(next) })
      .onConflictDoUpdate({ target: appState.key, set: { value: JSON.stringify(next) } })
      .run();
    router.setOpenRouterSettings(next);
    res.json(router.openRouterSettings());
  });

  app.post("/api/settings/openrouter/test", async (_req: Request, res: Response) => {
    try {
      await router.openrouter.testConnection();
      res.json({ ok: true, message: "OpenRouter accepted your API key. Your connection is ready." });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Could not reach OpenRouter" });
    }
  });

  // ---------- model preferences (Settings → Models) ----------
  // Precedence: env var > saved preference (if still installed) > documented
  // default. `effectiveModels()` reports the source so the UI can explain
  // exactly what is in effect (e.g. env overriding the saved choice).
  app.get("/api/settings/models", async (req: Request, res: Response) => {
    await router.ensureInstalledModels(req.query.refresh === "1");
    res.json(router.effectiveModels());
  });

  app.put("/api/settings/models", async (req: Request, res: Response) => {
    const parsed = z
      .object({
        fast: z.string().min(1).max(120).nullable().optional(),
        quality: z.string().min(1).max(120).nullable().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid model settings", detail: parsed.error.flatten() });
    const body = parsed.data;
    const installed = await router.ensureInstalledModels();
    if (installed.length === 0) {
      return res.status(503).json({ error: "Ollama unreachable — cannot validate the selected models (start it and retry)" });
    }
    // Omitted roles keep their current saved preference.
    const current = router.effectiveModels();
    const next: { fast: string | null; quality: string | null } = {
      fast: body.fast !== undefined ? body.fast : current.fast.saved,
      quality: body.quality !== undefined ? body.quality : current.quality.saved,
    };
    for (const role of ["fast", "quality"] as const) {
      if (next[role] && !installed.includes(next[role]!)) {
        return res.status(400).json({ error: `${role} model "${next[role]}" is not installed in Ollama — pick from the detected list` });
      }
    }
    db.insert(appState)
      .values({ key: "models", value: JSON.stringify(next) })
      .onConflictDoUpdate({ target: appState.key, set: { value: JSON.stringify(next) } })
      .run();
    router.setSavedModels(next.fast, next.quality);
    res.json(router.effectiveModels());
  });

  // ---------- local backup & restore (roadmap C) ----------
  app.get("/api/backups", (_req: Request, res: Response) => {
    res.json({ backups: backups.list(), database_path: ctx.path, backups_path: backups.dir });
  });

  app.post("/api/backups", async (req: Request, res: Response) => {
    const body = z.object({ label: z.string().max(60).nullable().optional() }).parse(req.body ?? {});
    res.status(201).json(await backups.create(body.label ?? null));
  });

  app.post("/api/backups/:name/restore", async (req: Request, res: Response) => {
    const name = p(req, "name");
    const verr = backups.validate(name);
    if (verr) return res.status(400).json({ error: verr });
    try {
      // 1) re-validate + 2) safety snapshot of the CURRENT database (live handle)
      const { safetyName, backupFile } = await backups.prepareRestore(name);
      // 3) close the live connection (WAL checkpoints on close). The DbContext
      //    proxy keeps every repository wired across the swap.
      ctx.close();
      try {
        // 4) stage the copy, re-validate it, atomically swap the file
        backups.performSwap(backupFile);
      } catch (err) {
        // The original file is still in place — reopen so the server keeps serving.
        ctx.swap();
        throw err;
      }
      // 5) reopen the restored file and bring in-memory state in line with it.
      ctx.swap();
      runMigrations(ctx.sqlite); // idempotent — the backup may predate schema additions
      loadSavedModels(db, router); // model preferences come from the restored app_state
      router.setOpenRouterSettings(readOpenRouterPreferences(db));
      nodeRepo.markOrphanedAsFailed(); // in-flight nodes can't survive the swap
      const canvases = canvasRepo.list();
      res.json({
        restored: name,
        safety_backup: safetyName,
        canvases: canvases.length,
        nodes: canvases.reduce((a, c) => a + c.node_count, 0),
      });
    } catch (err) {
      res.status(500).json({ error: `Restore failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // ---------- global search across the learning map (roadmap B) ----------
  // SQL LIKE over every node (question, answer, key terms, title) joined to its
  // canvas — fully local, over the same rows the app already stores. Ranked:
  // question > title > key term > answer body, with a bonus for front-of-text hits.
  app.get("/api/search", (req: Request, res: Response) => {
    const q = String(req.query.q ?? "").trim();
    if (!q) return res.json({ results: [] as object[] });
    const limit = Math.min(Math.max(Number(req.query.limit ?? 20), 1), 50);
    const pat = `%${q.replace(/[%_\\]/g, "")}%`;
    // Search is a deliberate user action. When a workspace is given, results are
    // filtered to it; the unfiltered form is the explicit "all workspaces" search.
    const searchCanvas = typeof req.query.canvas_id === "string" && req.query.canvas_id ? req.query.canvas_id : null;
    if (searchCanvas && !canvasRepo.get(searchCanvas)) return res.status(404).json({ error: "Canvas not found" });
    const match = or(like(nodes.question, pat), like(nodes.title, pat), like(nodes.key_terms, pat), like(nodes.answer_text, pat));
    const rows = db
      .select({
        id: nodes.id,
        canvas_id: nodes.canvas_id,
        title: nodes.title,
        question: nodes.question,
        answer_text: nodes.answer_text,
        key_terms: nodes.key_terms,
        created_at: nodes.created_at,
        canvas_title: canvases.title,
      })
      .from(nodes)
      .innerJoin(canvases, eq(nodes.canvas_id, canvases.id))
      .where(searchCanvas ? and(match, eq(nodes.canvas_id, searchCanvas)) : match)
      .all();

    const ql = q.toLowerCase();
    const scored = rows.map((r) => {
      const termText = Array.isArray(safeJson(r.key_terms)) ? (safeJson(r.key_terms) as string[]).join(" ") : r.key_terms;
      const has = (s: string) => s.toLowerCase().includes(ql);
      const qHit = has(r.question);
      const tHit = has(r.title);
      const termHit = has(termText);
      const aHit = has(r.answer_text);
      // field priority for display: question > title > term > answer
      const field = qHit ? "question" : tHit ? "title" : termHit ? "term" : "answer";
      const sourceText = field === "answer" ? r.answer_text : field === "term" ? termText : field === "title" ? r.title : r.question;
      let score = (qHit ? 40 : 0) + (tHit ? 30 : 0) + (termHit ? 25 : 0) + (aHit ? 10 : 0);
      if (q.length >= 4 && sourceText.toLowerCase().slice(0, 80).includes(ql)) score += 15;
      // ~120-char snippet centered on the first match
      const idx = sourceText.toLowerCase().indexOf(ql);
      const start = Math.max(0, idx - 40);
      const snippet =
        (start > 0 ? "…" : "") + sourceText.slice(start, start + 120).replace(/\s+/g, " ").trim() +
        (start + 120 < sourceText.length ? "…" : "");
      return {
        node_id: r.id,
        canvas_id: r.canvas_id,
        canvas_title: r.canvas_title,
        title: r.title,
        question: r.question,
        field,
        snippet: snippet || r.question.slice(0, 120),
        score,
        created_at: r.created_at,
      };
    });
    scored.sort((a, b) => b.score - a.score || b.created_at - a.created_at);
    res.json({ results: scored.slice(0, limit) });
  });

  app.get("/api/stats", (_req: Request, res: Response) => {
    res.json(statsRepo.getStats());
  });

  // ---------- canvases ----------
  app.get("/api/canvases", (_req: Request, res: Response) => {
    res.json(canvasRepo.list());
  });

  app.post("/api/canvases", (req: Request, res: Response) => {
    const body = z.object({ title: z.string().min(1).max(120).optional() }).parse(req.body ?? {});
    res.status(201).json(canvasRepo.create(body.title ?? "Untitled canvas"));
  });

  app.get("/api/canvases/:id", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    res.json(canvas);
  });

  app.patch("/api/canvases/:id", (req: Request, res: Response) => {
    const body = z.object({ title: z.string().min(1).max(120) }).parse(req.body);
    const updated = canvasRepo.rename(p(req, "id"), body.title);
    if (!updated) return res.status(404).json({ error: "Canvas not found" });
    res.json(updated);
  });

  app.delete("/api/canvases/:id", (req: Request, res: Response) => {
    const canvasId = p(req, "id");
    // Stop any work for this workspace and remove its generated files before the
    // row (and its cascades) disappear, so nothing is orphaned on disk.
    jobRepo.cancelForCanvas(canvasId);
    mediaStore.removeCanvas(canvasId);
    canvasRepo.delete(canvasId);
    res.status(204).end();
  });

  // ---------- nodes / graph ----------
  app.get("/api/canvases/:id/graph", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const nodes = nodeRepo.listByCanvas(p(req, "id"));
    res.json({
      canvas: { id: canvas.id, title: canvas.title, created_at: canvas.created_at, updated_at: canvas.updated_at },
      nodes,
      links: linkRepo.forCanvas(canvas.id),
      path: pathRepo.forCanvas(canvas.id),
      map: mapRepo.forCanvas(canvas.id),
    });
  });

  app.post("/api/canvases/:id/nodes", (req: Request, res: Response) => {
    const body = z
      .object({
        branch_origin: z.enum(["thread", "followup_box", "term_chip", "suggested_question", "manual_plus", "regenerate", "path_section", "material"]),
        question: z.string().min(1).max(2000),
        position: z.object({ x: z.number(), y: z.number() }),
        parent_id: z.string().uuid().nullable().optional(),
        material_id: z.string().uuid().optional(),
        profile: LearningProfile.optional(),
        explain_like: z.string().max(120).optional(),
      })
      .parse(req.body);
    if (!canvasRepo.get(p(req, "id"))) return res.status(404).json({ error: "Canvas not found" });
    if (body.parent_id && !ownedNode(p(req, "id"), body.parent_id)) {
      return res.status(400).json({ error: "parent_id does not belong to this workspace" });
    }
    if (body.material_id && !ownedMaterial(p(req, "id"), body.material_id)) {
      return res.status(400).json({ error: "material_id does not belong to this workspace" });
    }
    const now = Date.now();
    const node: NodeEntity = {
      id: crypto.randomUUID(),
      canvas_id: p(req, "id"),
      parent_id: body.parent_id ?? null,
      branch_origin: body.branch_origin,
      status: "pending",
      title: "",
      question: body.question,
      answer_text: "",
      key_terms: [],
      suggested_followups: [],
      tags: [],
      visual: null,
      position: body.position satisfies Position,
      width: 420,
      collapsed: false,
      saved_to_library: false,
      model_used: "",
      web_search_used: false,
      context_summary: "",
            mode: "",
            sources: [],
            provenance: null,
            gaps: [],
      material_id: body.material_id ?? null,
      sections: [],
      note: "",
      important: false,
      review_state: fsrs.initial(),
      created_at: now,
      updated_at: now,
    };
    nodeRepo.insert(node);
    canvasRepo.touch(p(req, "id"));
    statsRepo.registerActivity();
    statsRepo.addStars(1); // +1 star per node created
    res.status(201).json(node);
  });

  app.patch("/api/nodes/:id", (req: Request, res: Response) => {
    const body = z
      .object({
        position: z.object({ x: z.number(), y: z.number() }).optional(),
        width: z.number().min(280).max(900).optional(),
        collapsed: z.boolean().optional(),
        saved_to_library: z.boolean().optional(),
        title: z.string().max(120).optional(),
        note: z.string().max(2000).optional(),
        important: z.boolean().optional(),
      })
      .parse(req.body);
    const existing = nodeRepo.get(p(req, "id"));
    if (!existing) return res.status(404).json({ error: "Node not found" });
    nodeRepo.update(p(req, "id"), body);
    if (body.saved_to_library) {
      const n = nodeRepo.get(p(req, "id"))!;
      libraryRepo.insert({
        id: crypto.randomUUID(),
        canvas_id: n.canvas_id,
        node_id: n.id,
        title: n.title || n.question.slice(0, 60),
        question: n.question,
        answer_text: n.answer_text,
        visual_type: n.visual?.type ?? null,
        visual_spec: n.visual?.spec ?? null,
        tags: n.tags,
        saved_at: Date.now(),
      });
    }
    res.json(nodeRepo.get(p(req, "id")));
  });

  app.delete("/api/nodes/:id", (req: Request, res: Response) => {
    const doomed = nodeRepo.deleteSubtree(p(req, "id"));
    res.json({ deleted: doomed });
  });

  // ---------- ask (SSE pipeline) ----------
  app.post("/api/nodes/ask", (req: Request, res: Response) => {
    const parsed = AskRequest.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid ask request", detail: parsed.error.flatten() });
    }
    const ask = parsed.data;
    const canvas = canvasRepo.get(ask.canvas_id);
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    // Isolation: a follow-up, a regeneration and a grounding source must all
    // already belong to THIS workspace. A foreign id is rejected, never merged.
    if (ask.parent_id && !ownedNode(ask.canvas_id, ask.parent_id)) {
      return res.status(400).json({ error: "parent_id does not belong to this workspace" });
    }
    if (ask.regenerate_of && !ownedNode(ask.canvas_id, ask.regenerate_of)) {
      return res.status(400).json({ error: "regenerate_of does not belong to this workspace" });
    }
    if (ask.material_id && !ownedMaterial(ask.canvas_id, ask.material_id)) {
      return res.status(400).json({ error: "material_id does not belong to this workspace" });
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    const emit = (e: AskEvent) => {
      res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    const abort = new AbortController();
    // NB: req "close" fires as soon as the body is consumed; only abort when the
    // client actually disconnects before the stream ends.
    res.on("close", () => {
      if (!res.writableEnded) abort.abort();
    });

    // Title the conversation from the FIRST real Q&A content, and only while
    // the canvas is still "Untitled canvas" — so follow-up questions never
    // rename (title stability) and nothing is ever invented.
    const titleConversation = (canvasId: string, question: string, aiTitle?: string): void => {
      const derived = deriveCanvasTitle(question, aiTitle);
      if (!derived) return;
      const c = canvasRepo.get(canvasId);
      if (!c || (c.title !== "Untitled canvas" && c.title.trim() !== "")) return;
      canvasRepo.rename(canvasId, derived);
      emit({ type: "canvas_titled", canvas_id: canvasId, title: derived });
    };

    (async () => {
      // Declared outside the try so the finally (fallback naming) can see the
      // node whether it was created here or resolved for regeneration.
      let node: NodeEntity | undefined;
      try {
        let chain: NodeEntity[] = [];

        if (ask.branch_origin === "regenerate" && ask.regenerate_of) {
          node = nodeRepo.get(ask.regenerate_of);
          if (!node) return emit({ type: "error", node_id: null, message: "Node to regenerate not found" });
          nodeRepo.update(node.id, { status: "answering", answer_text: "", key_terms: [], suggested_followups: [] });
        } else {
          // material grounding (spec §12): resolve the source before creating the node
          node = {
            id: crypto.randomUUID(),
            canvas_id: ask.canvas_id,
            parent_id: ask.parent_id,
            branch_origin: ask.branch_origin,
            status: "answering",
            title: "",
            question: ask.question,
            answer_text: "",
            key_terms: [],
            suggested_followups: [],
            tags: [],
            visual: null,
            position: ask.position,
            width: 420,
            collapsed: false,
            saved_to_library: false,
            model_used: "",
            web_search_used: false,
            context_summary: "",
            mode: "",
            sources: [],
            provenance: null,
            gaps: [],
            material_id: ask.material_id ?? null,
            sections: [],
            note: "",
            important: false,
            review_state: fsrs.initial(),
            created_at: Date.now(),
            updated_at: Date.now(),
          };
          nodeRepo.insert(node);
          canvasRepo.touch(ask.canvas_id);
          statsRepo.registerActivity();
          statsRepo.addStars(1);
        }

        emit({ type: "node_created", node });

        // ancestor chain: root → ... → parent
        let cur = node.parent_id ? nodeRepo.get(node.parent_id) : undefined;
        while (cur) {
          chain.unshift(cur);
          cur = cur.parent_id ? nodeRepo.get(cur.parent_id) : undefined;
        }

        // personalization: request-level profile wins over the canvas default (spec §3)
        const profile = ask.profile ?? DEFAULT_PROFILE;
        // Grounding uses the passages that match THIS question. A 9k window of a
        // long PDF used to be whatever came first; retrieval makes it the part
        // that can actually support the answer.
        const material = ask.material_id
          ? await (async () => {
              const m = ownedMaterial(ask.canvas_id, ask.material_id);
              if (!m) return undefined;
              try {
                const found = await retrieve(
                  { chunks: chunkRepo, embedder },
                  { canvasId: ask.canvas_id, query: ask.question, materialId: m.id, k: 8, budgetChars: 9000 },
                );
                if (found.chunks.length > 0) return { title: m.title, content: chunksToGrounding(found.chunks, 9000) };
              } catch {
                // retrieval is an optimization; the stored text still works
              }
              return { title: m.title, content: m.content };
            })()
          : undefined;

        await runPipeline(
          node,
          chain,
          {
            request: ask,
            abort: abort.signal,
            profile,
            material,
            // Name the conversation the moment the answer settles — not at
            // pipeline end (the post-answer enhancements can take minutes).
            onAnswerSettled: (_nodeId, title, question) => titleConversation(ask.canvas_id, question, title),
          },
          { router, nodes: nodeRepo },
          emit,
        );
      } catch (err) {
        emit({ type: "error", node_id: null, message: err instanceof Error ? err.message : String(err) });
      } finally {
        // Fallback naming: if the pipeline failed before the answer settled
        // (no onAnswerSettled), still title the conversation from the real
        // question. On the success path the canvas is already named → no-op.
        if (node) {
          const settled = nodeRepo.get(node.id);
          titleConversation(ask.canvas_id, settled?.question ?? ask.question, (settled?.title ?? "").trim() || undefined);
        }
        res.end();
      }
    })();
  });

  // ---------- checkpoints (in-video / in-lesson questions) ----------
  /** Grade one answer and write mastery for the checkpoint's concept. */
  app.post("/api/checkpoints/grade", async (req: Request, res: Response) => {
    const body = GradeCheckpointRequest.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: "Invalid checkpoint answer", detail: body.error.flatten() });
    if (!canvasRepo.get(body.data.canvas_id)) return res.status(404).json({ error: "Canvas not found" });

    // The question is looked up, never taken from the client: an answer can only
    // be graded against the checkpoint that actually belongs to this workspace.
    let check: { prompt: string; answer: string; concept: string } | undefined;
    if (body.data.source_kind === "video") {
      const asset = mediaRepo.get(body.data.source_id);
      if (!asset || asset.canvas_id !== body.data.canvas_id || asset.kind !== "video") {
        return res.status(404).json({ error: "That video is not in this workspace" });
      }
      const chapters = Array.isArray(asset.meta.chapters)
        ? (asset.meta.chapters as { check?: { prompt: string; answer: string; concept: string } }[])
        : [];
      check = chapters[body.data.ord]?.check;
    } else {
      const lesson = courseRepo.getLesson(body.data.canvas_id, body.data.source_id);
      if (!lesson) return res.status(404).json({ error: "That lesson is not in this workspace" });
      const checks = (lesson.content?.blocks ?? []).filter(
        (b): b is { type: "check"; prompt: string; answer: string; concept: string } => b.type === "check",
      );
      check = checks[body.data.ord];
    }
    if (!check) return res.status(404).json({ error: "There is no checkpoint at that moment" });

    try {
      const raw = await router.generateJsonWithRetry("fast", {
        system: CHECKPOINT_GRADE_SYSTEM,
        prompt: checkpointGradePrompt({ prompt: check.prompt, expected: check.answer, answer: body.data.answer }),
        temperature: 0.2,
        maxTokens: 450,
      });
      const grade = normalizeGrade(raw);
      const now = Date.now();
      const attempt = checkpointRepo.insert({
        id: crypto.randomUUID(),
        canvas_id: body.data.canvas_id,
        source_kind: body.data.source_kind,
        source_id: body.data.source_id,
        ord: body.data.ord,
        concept: check.concept,
        prompt: check.prompt,
        answer: body.data.answer.slice(0, 2000),
        verdict: grade.verdict,
        score: grade.score,
        feedback: grade.feedback,
        created_at: now,
      });

      const key = conceptKey(check.concept) || check.concept.slice(0, 80);
      const existing = conceptMasteryRepo.get(body.data.canvas_id, key);
      const next = fsrs.grade(
        existing?.review_state ?? fsrs.initial(),
        grade.verdict === "correct" ? "good" : grade.verdict === "partial" ? "hard" : "again",
      );
      conceptMasteryRepo.upsert({
        concept: key,
        canvas_id: body.data.canvas_id,
        review_state: next,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      });
      statsRepo.registerActivity();
      res.json({ attempt, mastery: { concept: key, due_at: next.due_at, times_reviewed: next.times_reviewed } });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : "Could not grade that answer" });
    }
  });

  /** Attempts for one video or lesson, in this workspace only. */
  app.get("/api/canvases/:id/checkpoints", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    const kind = req.query.source_kind === "lesson" ? "lesson" : req.query.source_kind === "video" ? "video" : null;
    const sourceId = typeof req.query.source_id === "string" ? req.query.source_id : "";
    if (!kind || !sourceId) return res.status(400).json({ error: "source_kind and source_id are required" });
    if (kind === "video") {
      const asset = mediaRepo.get(sourceId);
      if (!asset || asset.canvas_id !== canvasId) return res.status(404).json({ error: "That video is not in this workspace" });
    } else if (!courseRepo.getLesson(canvasId, sourceId)) {
      return res.status(404).json({ error: "That lesson is not in this workspace" });
    }
    res.json({ attempts: checkpointRepo.listForSource(canvasId, kind as CheckpointSource, sourceId) });
  });

  // ---------- review (FSRS) ----------
  app.get("/api/review/due", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const limit = Number(req.query.limit ?? 50);
    res.json(nodeRepo.listDueInCanvas(canvasId, Date.now(), Math.min(Math.max(limit, 1), 200)));
  });

  app.post("/api/review/:nodeId", (req: Request, res: Response) => {
    const body = z.object({ grade: z.enum(["again", "hard", "good", "easy"]) }).parse(req.body);
    const node = nodeRepo.get(p(req, "nodeId"));
    if (!node) return res.status(404).json({ error: "Node not found" });
    const next = fsrs.grade(node.review_state, body.grade);
    nodeRepo.update(node.id, { review_state: next });
    statsRepo.registerActivity();
    statsRepo.addStars(2); // +2 stars per completed review
    res.json({ review_state: next, stats: statsRepo.getStats() });
  });

  // ---------- library ----------
  app.get("/api/library", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    res.json(libraryRepo.list(canvasId));
  });

  app.delete("/api/library/:id", (req: Request, res: Response) => {
    libraryRepo.delete(p(req, "id"));
    res.status(204).end();
  });

  app.get("/api/canvases/:id/language", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    res.json({ language: contentLanguage(canvasId) });
  });

  app.put("/api/canvases/:id/language", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    const body = ContentLanguage.safeParse((req.body ?? {}).language);
    if (!body.success) return res.status(400).json({ error: "Unsupported content language" });
    db
      .insert(appState)
      .values({ key: `language:${canvasId}`, value: JSON.stringify(body.data) })
      .onConflictDoUpdate({ target: appState.key, set: { value: JSON.stringify(body.data) } })
      .run();
    res.json({ language: body.data });
  });


  // ---------- local agent bridge (P2.5) --------------------------------------
  const bridgeRepo = new BridgeRepo(db);

  const bridgeView = (canvasId: string): BridgeConfigView => {
    const config = bridgeRepo.config(canvasId);
    return {
      enabled: Boolean(config),
      workspace_id: canvasId,
      scopes: config?.scopes ?? [],
      token_prefix: config?.prefix ?? null,
      created_at: config?.created_at ?? null,
      last_used_at: config?.last_used_at ?? null,
      calls: bridgeRepo.callCount(canvasId),
    };
  };

  app.get("/api/canvases/:id/bridge", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    res.json(bridgeView(canvasId));
  });

  /** Enable, or rotate the token with new scopes. The old token stops working at once. */
  app.post("/api/canvases/:id/bridge", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    const body = BridgeEnableRequest.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: "Pick at least one bridge scope", detail: body.error.flatten() });
    const token = newBridgeToken();
    bridgeRepo.save(canvasId, {
      hash: hashBridgeToken(token),
      prefix: tokenPrefix(token),
      scopes: body.data.scopes,
      created_at: Date.now(),
      last_used_at: null,
    });
    res.status(201).json({ token, config: bridgeView(canvasId) });
  });

  app.delete("/api/canvases/:id/bridge", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    bridgeRepo.remove(canvasId);
    res.json(bridgeView(canvasId));
  });

  app.get("/api/canvases/:id/bridge/log", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    res.json({ entries: bridgeRepo.entries(canvasId, 30) });
  });

  /**
   * Authenticated bridge route. Every authorised attempt is logged with its final
   * status, and a loopback check keeps the bridge off the network.
   */
  const bridgeCall = (
    scope: BridgeScope,
    handler: (canvasId: string, req: Request, res: Response) => void,
  ) => {
    return (req: Request, res: Response) => {
      const remote = req.socket.remoteAddress ?? req.ip;
      if (!isLoopback(remote)) return res.status(403).json({ error: "The local bridge only accepts loopback connections" });
      const header = req.get("authorization") ?? "";
      const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
      const found = token ? bridgeRepo.resolve(token) : null;
      if (!found) return res.status(401).json({ error: "A valid bridge token is required" });
      if (!found.config.scopes.includes(scope)) {
        bridgeRepo.log(found.canvas_id, { method: req.method, path: req.originalUrl, status: 403, detail: `missing ${scope} scope` });
        return res.status(403).json({ error: `This token does not include the ${scope} scope` });
      }
      bridgeRepo.touch(found.canvas_id);
      res.once("finish", () => {
        bridgeRepo.log(found.canvas_id, {
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          detail: res.statusCode < 400 ? "" : String(res.locals.bridgeDetail ?? ""),
        });
      });
      handler(found.canvas_id, req, res);
    };
  };

  app.get(
    "/api/bridge/workspace",
    bridgeCall("read", (canvasId, _req, res) => {
      const sources = materialRepo.listForCanvas(canvasId);
      res.json({
        id: canvasId,
        title: bridgeRepo.workspaceTitle(canvasId),
        sources: sources.length,
        courses: courseRepo.list(canvasId).length,
        answers: nodeRepo.listByCanvas(canvasId).filter((n) => n.status === "complete").length,
      });
    }),
  );

  app.get(
    "/api/bridge/sources",
    bridgeCall("read", (canvasId, _req, res) => {
      res.json({
        sources: materialRepo.listForCanvas(canvasId).map((m) => ({
          id: m.id,
          title: m.title,
          kind: m.kind,
          char_count: m.char_count,
          summary: m.summary,
          concepts: m.concepts,
          chunk_count: m.chunk_count,
        })),
      });
    }),
  );

  app.get(
    "/api/bridge/sources/:id",
    bridgeCall("read", (canvasId, req, res) => {
      const material = materialRepo.get(p(req, "id"));
      if (!material || material.canvas_id !== canvasId) return res.status(404).json({ error: "Source not found in this workspace" });
      res.json({
        id: material.id,
        title: material.title,
        kind: material.kind,
        content: material.content.slice(0, 40_000),
        summary: material.summary,
        key_points: material.key_points,
        concepts: material.concepts,
      });
    }),
  );

  app.get(
    "/api/bridge/courses",
    bridgeCall("read", (canvasId, _req, res) => {
      res.json({ courses: courseRepo.list(canvasId) });
    }),
  );

  app.get(
    "/api/bridge/courses/:id",
    bridgeCall("read", (canvasId, req, res) => {
      const course = courseRepo.get(canvasId, p(req, "id"));
      if (!course) return res.status(404).json({ error: "Course not found in this workspace" });
      res.json({ course });
    }),
  );

  /** Create a reviewed plan; the caller may ask for lesson generation in the same call. */
  app.post(
    "/api/bridge/courses",
    bridgeCall("course_create", (canvasId, req, res) => {
      const body = BridgeCourseRequest.safeParse(req.body ?? {});
      if (!body.success) return res.status(400).json({ error: "Invalid course request", detail: body.error.flatten() });
      const plan = CoursePlan.safeParse(body.data.plan);
      if (!plan.success) return res.status(422).json({ error: "The plan did not match the course shape", detail: plan.error.flatten() });
      if (coursePlanLessonCount(plan.data) > MAX_COURSE_LESSONS) {
        return res.status(422).json({ error: `A course can hold at most ${MAX_COURSE_LESSONS} lessons` });
      }
      if (body.data.source_id && !ownedMaterial(canvasId, body.data.source_id)) {
        return res.status(404).json({ error: "That source is not in this workspace" });
      }
      const course = courseRepo.create(canvasId, crypto.randomUUID(), plan.data, body.data.source_id);
      let job = null;
      if (body.data.generate) {
        job = jobRepo.create({
          id: crypto.randomUUID(),
          canvas_id: canvasId,
          kind: COURSE_GENERATE_KIND,
          target_id: course.id,
          payload: { course_id: course.id, language: contentLanguage(canvasId) },
        });
      }
      res.status(201).json({ course, job });
    }),
  );

  // ---------- export / import (PRD FR21) ----------
  /**
   * Shareable export (roadmap 7): the full learning workspace as one JSON file —
   * canvases + nodes + per-canvas thinking maps + concept links + knowledge cards +
   * source materials (with content). Local-first: a file you send to someone IS the share.
   */
  app.get("/api/export", (req: Request, res: Response) => {
    const canvases = canvasRepo.list();
    const all = canvases.map((c) => ({
      canvas: c,
      nodes: nodeRepo.listByCanvas(c.id),
      maps: mapRepo.forCanvas(c.id),
      links: linkRepo.forCanvasFull(c.id),
    }));
    res.setHeader("Content-Disposition", 'attachment; filename="ponder-learning-map.json"');
    res.json({
      app: "ponder",
      version: 3,
      exported_at: new Date().toISOString(),
      canvases: all,
      // Evidence boards are per canvas and travel with their workspace.
      boards: canvases.map((c) => ({ canvas_id: c.id, entries: readBoard(c.id) })),
      // Export is the one explicit cross-workspace action; it never feeds model context.
      cards: cardRepo.allForExport(),
      materials: materialRepo.listFullForExport(),
    });
  });

  app.post("/api/import", (req: Request, res: Response) => {
    const raw = req.body as {
      canvases?: {
        canvas: { id: string; title?: string; created_at?: number; updated_at?: number };
        nodes?: NodeEntity[];
        maps?: ThinkingMap | null;
        links?: { id: string; source: string; target: string; label?: string; created_at?: number }[];
      }[];
      cards?: KnowledgeCard[];
      materials?: SourceMaterial[];
      boards?: { canvas_id?: string; entries?: unknown }[];
    };
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.canvases)) {
      return res.status(400).json({ error: "Not a valid Ponder export file" });
    }
    // Incompatible schema versions are rejected explicitly, never mis-imported:
    // legacy v1 files (no version field) and v2 are supported; anything else is
    // a different Ponder version.
    const version = (raw as { version?: unknown }).version;
    if (version != null && version !== 1 && version !== 2 && version !== 3) {
      return res.status(400).json({ error: `Unsupported export version ${String(version)} — this file came from a different Ponder version` });
    }
    const now = Date.now();
    let canvasesImported = 0;
    let nodesImported = 0;
    let mapsImported = 0;
    let linksImported = 0;
    let cardsImported = 0;
    let materialsImported = 0;
    for (const c of raw.canvases.slice(0, 200)) {
      const cv = c?.canvas;
      if (!cv?.id || canvasRepo.get(cv.id)) continue; // id collision → skip (idempotent re-import)
      db.insert(canvases)
        .values({ id: cv.id, title: cv.title ?? "Imported canvas", created_at: cv.created_at ?? now, updated_at: cv.updated_at ?? now })
        .run();
      canvasesImported++;
      for (const n of c.nodes ?? []) {
        if (!n?.id || n.canvas_id !== cv.id || nodeRepo.get(n.id)) continue;
        nodeRepo.insert(n);
        nodesImported++;
      }
      if (c.maps?.id) {
        mapRepo.create(c.maps);
        mapsImported++;
      }
      for (const l of c.links ?? []) {
        if (!l?.id || !l.source || !l.target || linkRepo.getLink(l.id)) continue;
        linkRepo.insertLink({ id: l.id, canvas_id: cv.id, source: l.source, target: l.target, label: l.label ?? "", created_at: l.created_at ?? now });
        linksImported++;
      }
    }
    for (const m of raw.materials ?? []) {
      if (!m?.id || materialRepo.get(m.id)) continue;
      const target = m.canvas_id && canvasRepo.get(m.canvas_id) ? m.canvas_id : importedCanvasId();
      materialRepo.insert({ ...m, canvas_id: target });
      materialsImported++;
    }
    for (const k of raw.cards ?? []) {
      if (!k?.id || cardRepo.get(k.id)) continue;
      const fromNode = k.node_id ? nodeRepo.get(k.node_id)?.canvas_id : undefined;
      const target =
        k.canvas_id && canvasRepo.get(k.canvas_id) ? k.canvas_id : fromNode ?? importedCanvasId();
      cardRepo.insert({ ...k, canvas_id: target });
      cardsImported++;
    }
    let boardsImported = 0;
    for (const b of raw.boards ?? []) {
      if (!b?.canvas_id || !canvasRepo.get(b.canvas_id)) continue;
      const parsed = BoardEntries.safeParse(b.entries);
      if (!parsed.success || parsed.data.length === 0) continue;
      if (readBoard(b.canvas_id).length > 0) continue; // idempotent re-import
      saveBoard(b.canvas_id, parsed.data);
      boardsImported++;
    }

    res.json({
      canvases_imported: canvasesImported,
      nodes_imported: nodesImported,
      maps_imported: mapsImported,
      links_imported: linksImported,
      cards_imported: cardsImported,
      materials_imported: materialsImported,
      boards_imported: boardsImported,
    });
  });

  // ---------- canvas-wide summary node (M7) ----------
  app.post("/api/canvases/:id/summarize", async (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const nodes = nodeRepo.listByCanvas(canvas.id).filter((n) => n.status === "complete");
    if (nodes.length === 0) return res.status(400).json({ error: "No completed nodes to summarize" });
    const material = nodes.map((n) => `Q: ${n.question}\nA: ${n.answer_text.slice(0, 500)}`).join("\n\n").slice(0, 12000);
    try {
      const meta = (await generateJsonLenient(router, "fast", {
        system:
          'You output ONLY a JSON object, no other text. Shape: {"summary": "<max 150 words reviewing what the learner explored on this canvas, second person, encouraging tone>", "title": "<max 4 words, like Session Review: Topic>"}',
        prompt: `Canvas: ${canvas.title}\n\nQ&A exchanges:\n${material}`,
        temperature: 0.3,
        maxTokens: 350,
      })) as { summary?: string; title?: string };
      const now = Date.now();
      const node: NodeEntity = {
        id: crypto.randomUUID(),
        canvas_id: canvas.id,
        parent_id: null,
        branch_origin: "thread",
        status: "complete",
        title: (meta.title ?? "Session Review").slice(0, 60),
        question: `Summarize what I learned on "${canvas.title}"`,
        answer_text: meta.summary ?? "",
        key_terms: [],
        suggested_followups: [],
        tags: ["review"],
        visual: null,
        position: { x: 0, y: 800 },
        width: 420,
        collapsed: false,
        saved_to_library: false,
        model_used: "canvas:summarizer",
        web_search_used: false,
        context_summary: "",
            mode: "",
            sources: [],
            provenance: null,
            gaps: [],
        material_id: null,
        sections: [],
        note: "",
        important: false,
        review_state: fsrs.initial(),
        created_at: now,
        updated_at: now,
      };
      nodeRepo.insert(node);
      canvasRepo.touch(canvas.id);
      res.status(201).json(node);
    } catch (err) {
      res.status(502).json({ error: `Summarizer failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // ---------- personalization: canvas profile (spec §3) ----------
  // ---------- evidence board (thinking-spec §9) — one per workspace ----------
  app.get("/api/canvases/:id/board", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    res.json({ entries: readBoard(canvas.id) });
  });

  app.put("/api/canvases/:id/board", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const parsed = BoardEntries.safeParse((req.body as { entries?: unknown } | undefined)?.entries);
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid board", detail: parsed.error.flatten() });
    }
    saveBoard(canvas.id, parsed.data);
    res.json({ entries: parsed.data });
  });

  app.get("/api/canvases/:id/profile", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    res.json({ profile: profileOf(canvas.id) });
  });

  app.put("/api/canvases/:id/profile", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const profile = LearningProfile.parse(req.body);
    db.insert(appState)
      .values({ key: `profile:${canvas.id}`, value: JSON.stringify(profile) })
      .onConflictDoUpdate({ target: appState.key, set: { value: JSON.stringify(profile) } })
      .run();
    res.json({ profile });
  });

  // ---------- learning paths (spec §2, §18) ----------
  app.post("/api/canvases/:id/path", async (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const body = z
      .object({
        topic: z.string().min(1).max(300).optional(),
        source_id: z.string().uuid().optional(),
        profile: LearningProfile.optional(),
      })
      .parse(req.body ?? {});
    // topic: explicit, or derived from the canvas's existing nodes
    let topic = body.topic?.trim() ?? "";
    let material: string | null = null;
    if (body.source_id) {
      const m = ownedMaterial(canvas.id, body.source_id);
      if (!m) return res.status(404).json({ error: "Source material not found" });
      material = `${m.title}\n\n${m.content}`;
      if (!topic) topic = m.title;
    }
    if (!topic) {
      const done = nodeRepo.listByCanvas(canvas.id).filter((n) => n.status === "complete");
      if (done.length === 0) return res.status(400).json({ error: "Ask a question first — a learning path needs something to build from" });
      topic = done.map((n) => n.title || n.question).slice(0, 6).join(", ");
    }
    try {
      const meta = (await generateJsonLenient(router, "fast", {
        system: PATH_SYSTEM,
        prompt: pathPrompt(topic, body.profile ?? DEFAULT_PROFILE, material),
        temperature: 0.4,
        maxTokens: 800,
      })) as { title?: string; goal?: string; sections?: { title?: string; points?: string[] }[] };
      const sections = (meta.sections ?? [])
        .filter((s) => s?.title)
        .slice(0, 8)
        .map((s) => ({
          id: crypto.randomUUID(),
          title: String(s.title).slice(0, 80),
          points: (s.points ?? []).filter((x) => typeof x === "string").slice(0, 4),
          node_id: null,
        }));
      if (!sections.length) return res.status(502).json({ error: "Could not generate a learning path" });
      const existing = pathRepo.forCanvas(canvas.id);
      if (existing) pathRepo.delete(existing.id);
      const path: LearningPath = {
        id: crypto.randomUUID(),
        canvas_id: canvas.id,
        source_id: body.source_id ?? null,
        title: (meta.title ?? topic).slice(0, 80),
        goal: (meta.goal ?? "").slice(0, 200),
        sections,
        created_at: Date.now(),
      };
      pathRepo.create(path);
      res.status(201).json(path);
    } catch (err) {
      res.status(502).json({ error: `Path generation failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  /** Start a path section: creates a real node and runs the pipeline for it (spec §2). */
  app.post("/api/paths/:id/sections/:sectionId/start", (req: Request, res: Response) => {
    const path = db.select().from(learningPaths).where(eq(learningPaths.id, p(req, "id"))).get();
    if (!path) return res.status(404).json({ error: "Path not found" });
    const sections = JSON.parse(path.sections) as { id: string; title: string; points: string[]; node_id: string | null }[];
    const section = sections.find((s) => s.id === p(req, "sectionId"));
    if (!section) return res.status(404).json({ error: "Section not found" });
    if (section.node_id) {
      const existing = nodeRepo.get(section.node_id);
      if (existing && existing.status !== "failed") return res.json(existing);
      // A failed node (e.g. killed mid-stream) gets replaced by a fresh attempt below.
      if (existing) nodeRepo.delete(existing.id);
    }
    const question = `Teach me: ${section.title}`;
    const now = Date.now();
    const node: NodeEntity = {
      id: crypto.randomUUID(),
      canvas_id: path.canvas_id,
      parent_id: null,
      branch_origin: "path_section",
      status: "answering",
      title: "",
      question,
      answer_text: "",
      key_terms: [],
      suggested_followups: [],
      tags: [],
      visual: null,
      position: { x: 0, y: 0 },
      width: 420,
      collapsed: false,
      saved_to_library: false,
      model_used: "",
      web_search_used: false,
      context_summary: "",
            mode: "",
            sources: [],
            provenance: null,
            gaps: [],
      material_id: path.source_id,
      sections: [],
      note: "",
      important: false,
      review_state: fsrs.initial(),
      created_at: now,
      updated_at: now,
    };
    nodeRepo.insert(node);
    pathRepo.startSection(path.id, section.id, node.id);
    res.status(201).json(node);
    // Run the real pipeline for the new section node (background — the HTTP response
    // is already sent; the node streams into the store when the client reloads the
    // graph or via the canvas's normal polling/refresh flows).
    const material = path.source_id ? materialRepo.get(path.source_id) : undefined;
    void runPipeline(
      node,
      [],
      {
        request: {
          canvas_id: path.canvas_id,
          parent_id: null,
          branch_origin: "path_section",
          question,
          position: node.position,
          model_speed: "fast",
          web_search: false,
        },
        abort: new AbortController().signal,
        profile: profileOf(path.canvas_id),
        material: material ? { title: material.title, content: material.content } : undefined,
      },
      { router, nodes: nodeRepo },
      () => {}, // no SSE client here; events persist via nodeRepo
    );
  });

  // ---------- practice (spec §8, §9) ----------
  app.post("/api/practice/generate", async (req: Request, res: Response) => {
    const body = z
      .object({ node_id: z.string().uuid(), count: z.number().int().min(1).max(5).default(3) })
      .parse(req.body);
    const node = nodeRepo.get(body.node_id);
    if (!node) return res.status(404).json({ error: "Node not found" });
    if (node.status !== "complete") return res.status(400).json({ error: "Answer must complete before practicing" });
    // context: the node's own material when grounded, otherwise node + ancestor chain
    let source = node.answer_text;
    if (node.material_id) {
      const m = ownedMaterial(node.canvas_id, node.material_id);
      if (m) source = `${m.title}\n\n${m.content.slice(0, 4000)}`;
    } else {
      const chain: NodeEntity[] = [];
      let cur = node.parent_id ? nodeRepo.get(node.parent_id) : undefined;
      while (cur) {
        chain.unshift(cur);
        cur = cur.parent_id ? nodeRepo.get(cur.parent_id) : undefined;
      }
      if (chain.length) source = `${chain.map((c) => `Q: ${c.question}\nA: ${c.answer_text.slice(0, 300)}`).join("\n")}\n\n${node.answer_text}`;
    }
    try {
      const r = (await generateJsonLenient(router, "fast", {
        system: PRACTICE_SYSTEM,
        prompt: practicePrompt(`Topic: ${node.title || node.question}\n\n${source}`, body.count),
        temperature: 0.5,
        maxTokens: 900,
      })) as { exercises?: unknown[] };
      const exercises = (r.exercises ?? [])
        .map((e) => Exercise.safeParse(e))
        .filter((x) => x.success)
        .map((x) => x.data)
        .slice(0, body.count);
      if (!exercises.length) return res.status(502).json({ error: "Could not generate valid exercises" });
      res.json({ exercises });
    } catch (err) {
      res.status(502).json({ error: `Practice generation failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.post("/api/practice/answer", async (req: Request, res: Response) => {
    const body = z
      .object({
        exercise: Exercise,
        response: z.unknown(),
        node_id: z.string().uuid().nullable().optional(),
        canvas_id: z.string().uuid().nullable().optional(),
      })
      .parse(req.body);
    const ex = body.exercise;
    // Every attempt is attributed to exactly one workspace, inferred from its node
    // when one is given. A mismatch between node and canvas is rejected.
    let attemptCanvas = body.canvas_id ?? null;
    if (body.node_id) {
      const n = nodeRepo.get(body.node_id);
      if (!n) return res.status(404).json({ error: "Node not found" });
      if (attemptCanvas && attemptCanvas !== n.canvas_id) {
        return res.status(400).json({ error: "node_id does not belong to this workspace" });
      }
      attemptCanvas = n.canvas_id;
    }
    if (!attemptCanvas) return res.status(400).json({ error: "canvas_id is required for a practice attempt" });
    if (!canvasRepo.get(attemptCanvas)) return res.status(404).json({ error: "Canvas not found" });
    let correct: boolean | null = null;
    let graded = null as null | { correct: boolean; partial: boolean; feedback: string; concept: string };
    // objective types grade deterministically; free text uses the AI grader (spec §9)
    if (ex.type === "multiple_choice") {
      correct = body.response === ex.correct_index;
    } else if (ex.type === "fill_blank") {
      correct = typeof body.response === "string" && body.response.trim().toLowerCase() === ex.answer.trim().toLowerCase();
    } else if (ex.type === "order_steps") {
      correct =
        Array.isArray(body.response) &&
        body.response.length === ex.steps.length &&
        body.response.every((v, i) => v === i);
    }
    if (correct === null) {
      // free-text (short_answer / scenario): AI-assisted grading against the model answer
      try {
        const g = (await generateJsonLenient(router, "fast", {
          system: GRADE_SYSTEM,
          prompt: gradePrompt(ex, body.response, ""),
          temperature: 0.1,
          maxTokens: 250,
        })) as { correct?: boolean; partial?: boolean; feedback?: string; concept?: string };
        graded = {
          correct: g.correct === true,
          partial: g.partial === true,
          feedback: (g.feedback ?? "").slice(0, 600),
          concept: (g.concept ?? "").slice(0, 60),
        };
        correct = graded.correct;
      } catch {
        return res.status(502).json({ error: "Grading failed — try again" });
      }
    } else {
      graded = { correct, partial: false, feedback: correct ? "Correct." : "Not quite.", concept: "" };
    }
    const attempt: PracticeAttempt = {
      id: crypto.randomUUID(),
      node_id: body.node_id ?? null,
      canvas_id: attemptCanvas,
      exercise: ex,
      response: body.response ?? null,
      correct,
      graded,
      created_at: Date.now(),
    };
    practiceRepo.insert(attempt);
    statsRepo.registerActivity();
    if (correct) statsRepo.addStars(2);
    res.json(attempt);
  });

  app.get("/api/practice/weak", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    res.json(practiceRepo.weakConcepts(canvasId));
  });

  /** Reinforcement (spec §9): a simpler re-explanation plus a fresh exercise for a weak concept. */
  app.post("/api/practice/reinforce", async (req: Request, res: Response) => {
    const body = z.object({ concept: z.string().min(1).max(120) }).parse(req.body);
    try {
      const r = (await generateJsonLenient(router, "fast", {
        system:
          'You output ONLY a JSON object. Shape: {"explanation": "<max 120 words, simpler re-explanation with a contrasting example>", "exercise": <one multiple_choice or fill_blank exercise object testing the same idea differently>}',
        prompt: `The learner has repeatedly missed this concept: "${body.concept}". Re-teach it more simply and generate one fresh exercise.`,
        temperature: 0.4,
        maxTokens: 500,
      })) as { explanation?: string; exercise?: unknown };
      const ex = Exercise.safeParse(r.exercise);
      res.json({ explanation: r.explanation ?? "", exercise: ex.success ? ex.data : null });
    } catch (err) {
      res.status(502).json({ error: `Reinforcement failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // ---------- spoken recall session plan (P1.5) ----------
  app.post("/api/canvases/:id/recall-session", (req: Request, res: Response) => {
    const canvasId = req.params.id ?? "";
    const canvas = canvasId ? canvasRepo.get(canvasId) : undefined;
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const nodes = nodeRepo
      .listByCanvas(canvasId)
      .filter((n) => n.status === "complete")
      .map((n) => ({
        id: n.id,
        title: n.title || n.question,
        question: n.question,
        answer_text: n.answer_text,
        review_due_at: n.review_state.due_at,
        review_times_reviewed: n.review_state.times_reviewed,
      }));
    res.json(buildRecallSession(canvasId, nodes));
  });

  // ---------- active recall / explain-back (research-spec §15) ----------
  app.post("/api/recall", async (req: Request, res: Response) => {
    const body = z
      .object({ node_id: z.string().uuid(), explanation: z.string().min(1).max(3000) })
      .parse(req.body);
    const node = nodeRepo.get(body.node_id);
    if (!node) return res.status(404).json({ error: "Node not found" });
    const sourceText = node.answer_text || node.question;
    try {
      const r = (await generateJsonLenient(router, "fast", {
        system: RECALL_SYSTEM,
        prompt: recallPrompt(sourceText, body.explanation),
        temperature: 0.2,
        maxTokens: 400,
      })) as { understanding?: string; missing?: string[]; misconception?: string; feedback?: string };
      // Small local models sometimes return missing as a string — normalize defensively.
      const missingRaw: unknown = r.missing;
      const missing = Array.isArray(missingRaw)
        ? missingRaw.filter((m): m is string => typeof m === "string").slice(0, 4)
        : typeof missingRaw === "string" && missingRaw.trim()
          ? [missingRaw.trim().slice(0, 120)]
          : [];
      const understanding = r.understanding === "strong" || r.understanding === "partial" || r.understanding === "weak" ? r.understanding : "partial";
      if (understanding === "strong") statsRepo.addStars(2);
      // Spaced-review integration (roadmap 6): pipe the recall grade into the node's
      // FSRS scheduler so a shaky explanation resurfaces sooner than a strong one.
      const gradeMap = { strong: "good", partial: "hard", weak: "again" } as const;
      const next = fsrs.grade(node.review_state, gradeMap[understanding]);
      nodeRepo.update(node.id, { review_state: next });

      // Scoped mastery: every key term on the answered node moves with the same
      // verdict, so the workspace review queue and concept graph stay in sync
      // with what the learner just demonstrated out loud.
      const masteryGrade = understanding === "strong" ? "good" : understanding === "partial" ? "hard" : "again";
      let masteryUpdated = 0;
      const now = Date.now();
      for (const term of node.key_terms.slice(0, 5)) {
        const key = conceptKey(term);
        if (!key) continue;
        const existing = conceptMasteryRepo.get(node.canvas_id, key);
        const nextMastery = fsrs.grade(existing?.review_state ?? fsrs.initial(), masteryGrade);
        conceptMasteryRepo.upsert({
          concept: key,
          canvas_id: node.canvas_id,
          review_state: nextMastery,
          created_at: existing?.created_at ?? now,
          updated_at: now,
        });
        masteryUpdated += 1;
      }
      res.json({
        understanding,
        missing,
        misconception: typeof r.misconception === "string" ? r.misconception.slice(0, 300) : "",
        feedback: typeof r.feedback === "string" ? r.feedback.slice(0, 800) : "",
        review_state: next,
        mastery_updated: masteryUpdated,
      });
    } catch (err) {
      res.status(502).json({ error: `Recall grading failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // ---------- knowledge cards (spec §10) ----------
  app.post("/api/cards", async (req: Request, res: Response) => {
    const body = z
      .object({ node_id: z.string().uuid(), concept: z.string().max(80).optional() })
      .parse(req.body);
    const node = nodeRepo.get(body.node_id);
    if (!node) return res.status(404).json({ error: "Node not found" });
    let source = `${node.question}\n${node.answer_text.slice(0, 3000)}`;
    if (node.material_id) {
      const m = ownedMaterial(node.canvas_id, node.material_id);
      if (m) source = `${m.title}\n\n${m.content.slice(0, 3000)}`;
    }
    try {
      const meta = (await generateJsonLenient(router, "fast", {
        system: CARD_SYSTEM,
        prompt: cardPrompt(node.title || node.question, source),
        temperature: 0.3,
        maxTokens: 300,
      })) as { concept?: string; explanation?: string; example?: string };
      if (!meta.concept) return res.status(502).json({ error: "Could not extract a concept" });
      const canvas = canvasRepo.get(node.canvas_id);
      const card: KnowledgeCard = {
        id: crypto.randomUUID(),
        node_id: node.id,
        canvas_id: node.canvas_id,
        concept: meta.concept.slice(0, 80),
        explanation: (meta.explanation ?? "").slice(0, 600),
        example: (meta.example ?? "").slice(0, 400),
        source: `${canvas?.title ?? "Canvas"} — ${node.title || node.question.slice(0, 60)}`,
        notes: "",
        due_at: Date.now() + 24 * 60 * 60 * 1000, // first review tomorrow
        times_reviewed: 0,
        last_reviewed_at: null,
        created_at: Date.now(),
      };
      cardRepo.insert(card);
      res.status(201).json(card);
    } catch (err) {
      res.status(502).json({ error: `Card creation failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.get("/api/cards", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    res.json(cardRepo.list(canvasId));
  });

  app.get("/api/cards/due", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    res.json(cardRepo.due(Date.now(), canvasId));
  });

  app.patch("/api/cards/:id", (req: Request, res: Response) => {
    const body = z.object({ notes: z.string().max(2000).optional() }).parse(req.body);
    if (body.notes !== undefined) cardRepo.updateNotes(p(req, "id"), body.notes);
    const card = cardRepo.get(p(req, "id"));
    if (!card) return res.status(404).json({ error: "Card not found" });
    res.json(card);
  });

  app.post("/api/cards/:id/review", (req: Request, res: Response) => {
    const body = z.object({ correct: z.boolean() }).parse(req.body);
    const card = cardRepo.review(p(req, "id"), body.correct);
    if (!card) return res.status(404).json({ error: "Card not found" });
    statsRepo.registerActivity();
    if (body.correct) statsRepo.addStars(2);
    res.json(card);
  });

  app.delete("/api/cards/:id", (req: Request, res: Response) => {
    cardRepo.delete(p(req, "id"));
    res.status(204).end();
  });

  // ---------- source materials (spec §12, research-spec §1) ----------
  app.post("/api/materials", async (req: Request, res: Response) => {
    const body = z
      .object({
        kind: z.enum(["text", "url"]),
        title: z.string().min(1).max(160).optional(),
        content: z.string().min(1).max(200_000).optional(),
        url: z.string().url().max(600).optional(),
        canvas_id: z.string().uuid(),
      })
      .parse(req.body);
    if (!canvasRepo.get(body.canvas_id)) return res.status(404).json({ error: "Canvas not found" });
    let content = body.content ?? "";
    let title = body.title ?? "";
    let kind: SourceMaterial["kind"] = body.kind;
    if (body.kind === "url") {
      if (!body.url) return res.status(400).json({ error: "url required for kind=url" });
      try {
        if (youtubeId(body.url)) {
          const video = await youtubeToText(body.url);
          content = video.text;
          kind = "youtube";
          if (!title) title = video.title;
        } else {
          const fetched = await fetchMaterialUrl(body.url);
          content = fetched.text;
          if (!title) title = fetched.title || body.url;
        }
      } catch (err) {
        return res.status(502).json({ error: err instanceof Error ? err.message : "Could not fetch that URL" });
      }
    }
    if (!content.trim()) return res.status(400).json({ error: "Material content is empty" });
    if (!title) title = content.trim().split(/\s+/).slice(0, 6).join(" ");
    const m: SourceMaterial = {
      id: crypto.randomUUID(),
      kind,
      title: title.slice(0, 160),
      content,
      char_count: content.length,
      canvas_id: body.canvas_id,
      summary: "",
      key_points: [],
      concepts: [],
      pages: [],
      time_map: [],
      indexed_at: null,
      chunk_count: 0,
      created_at: Date.now(),
    };
    materialRepo.insert(m);
    queueIngest(body.canvas_id, m.id);
    res.status(201).json(m);
  });

  /** Re-index a source: extract again from its stored text, re-chunk and re-embed. */
  app.post("/api/materials/:id/index", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const material = ownedMaterial(canvasId, p(req, "id"));
    if (!material) return res.status(404).json({ error: "Material not found" });
    const job = queueIngest(canvasId, material.id);
    res.status(202).json({ job, material_id: material.id });
  });

  /** Semantic (or keyword) search across this workspace's indexed passages. */
  app.get("/api/canvases/:id/retrieve", async (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 500) : "";
    if (!q.trim()) return res.status(400).json({ error: "Add a search query" });
    const k = Number(req.query.k) || 6;
    const materialId = typeof req.query.material_id === "string" ? req.query.material_id : undefined;
    if (materialId && !ownedMaterial(canvasId, materialId)) return res.status(404).json({ error: "Material not found" });
    const mode = req.query.mode === "lexical" ? "lexical" : "auto";
    const result = await retrieve(
      { chunks: chunkRepo, embedder },
      { canvasId, query: q, k, materialId, mode, budgetChars: 8000 },
    );
    res.json(result);
  });

  /** File upload: .txt/.md/.html/.pdf/.docx/.pptx/.epub → extracted text (base64 body, no multipart deps). */
  app.post("/api/materials/upload", (req: Request, res: Response) => {
    const body = MaterialUploadInput.safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: "Invalid upload", detail: body.error.flatten() });
    const { filename, content_base64, canvas_id } = body.data;
    if (!canvasRepo.get(canvas_id)) return res.status(404).json({ error: "Canvas not found" });
    const ext = filename.includes(".") ? filename.split(".").pop()!.toLowerCase() : "";
    const bytes = Buffer.byteLength(content_base64, "base64");

    // A recording becomes a source once a local Whisper install transcribes it.
    if (RECORDING_EXTS.has(ext)) {
      if (bytes > 60_000_000) return res.status(400).json({ error: "Recording too large (max 60 MB)" });
      if (bytes < 2_000) return res.status(400).json({ error: "That recording is empty" });
      const audioPath = path.join(uploadsDir, `${crypto.randomUUID()}.${ext}`);
      fs.writeFileSync(audioPath, Buffer.from(content_base64, "base64"));
      const job = jobRepo.create({
        id: crypto.randomUUID(),
        canvas_id,
        kind: TRANSCRIBE_MEDIA_KIND,
        target_id: null,
        payload: { audio_path: audioPath, filename, title: filename.replace(/\.[^.]+$/, "").slice(0, 160) },
      });
      return res.status(202).json({ job, status: "transcribing" });
    }

    const handler = extractorFor(filename);
    if (!handler) {
      return res.status(400).json({ error: "Supported files: .txt, .md, .html, .pdf, .docx, .pptx, .epub, or a recording (.mp3, .m4a, .wav, .mp4, .webm)" });
    }
    if (bytes > 25_000_000) {
      return res.status(400).json({ error: "File too large (max 25 MB)" });
    }
    const raw = Buffer.from(content_base64, "base64");
    let content: string;
    let kind: SourceMaterial["kind"];
    let pages: SourceMaterial["pages"] = [];
    try {
      if (handler === "pdf") {
        const doc = extractPdfDocument(raw);
        content = doc.text;
        pages = doc.pages;
        kind = "pdf";
      } else if (handler === "docx") {
        content = docxToText(raw);
        kind = "docx";
      } else if (handler === "pptx") {
        content = pptxToText(raw);
        kind = "pptx";
      } else if (handler === "epub") {
        content = epubToText(raw);
        kind = "epub";
      } else if (handler === "html") {
        content = htmlToText(raw.toString("utf8"));
        kind = "text";
      } else {
        content = raw.toString("utf8");
        if (looksBinary(content)) throw new Error("That file looks binary — export it as text or PDF first");
        kind = "text";
      }
    } catch (err) {
      return res.status(422).json({ error: err instanceof Error ? err.message : "Could not read that file" });
    }
    if (!content.trim()) return res.status(422).json({ error: "No readable text in that file" });
    const title = filename.replace(/\.[^.]+$/, "").slice(0, 160);
    const m: SourceMaterial = {
      id: crypto.randomUUID(),
      kind,
      title,
      content: content.slice(0, 200_000),
      char_count: content.length,
      canvas_id,
      summary: "",
      key_points: [],
      concepts: [],
      pages: pages.filter((p) => p.start < 200_000),
      time_map: [],
      indexed_at: null,
      chunk_count: 0,
      created_at: Date.now(),
    };
    materialRepo.insert(m);
    queueIngest(canvas_id, m.id);
    res.status(201).json(m);
  });

  /** Source Explorer data (research-spec §1): this canvas's materials + every answer's provenance. */
  app.get("/api/canvases/:id/sources", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const nodesInCanvas = nodeRepo.listByCanvas(canvas.id);
    const materials = materialRepo.listForCanvas(canvas.id).map((m) => ({
      id: m.id,
      kind: m.kind,
      title: m.title,
      char_count: m.char_count,
      canvas_id: m.canvas_id,
      summary: m.summary,
      key_points: m.key_points,
      concepts: m.concepts,
      cited_by: nodesInCanvas.filter((n) => n.provenance?.material_id === m.id || n.material_id === m.id).length,
      chunk_count: m.chunk_count,
      time_map: [],
      indexed_at: m.indexed_at,
      created_at: m.created_at,
    }));
    const answers = nodesInCanvas
      .filter((n) => n.status === "complete" && (n.provenance || n.sources.length > 0 || n.material_id))
      .map((n) => ({
        node_id: n.id,
        title: n.title || n.question.slice(0, 80),
        question: n.question,
        provenance: n.provenance,
        sources: n.sources,
        material_id: n.material_id,
      }));
    res.json({ materials, answers } satisfies CanvasSources);
  });

  app.get("/api/materials", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    res.json(materialRepo.list(canvasId));
  });

  app.get("/api/materials/:id", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const m = ownedMaterial(canvasId, p(req, "id"));
    if (!m) return res.status(404).json({ error: "Material not found" });
    res.json(m);
  });

  /** A citation's passage with surrounding context, for the source viewer. */
  app.get("/api/materials/:id/excerpt", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const m = ownedMaterial(canvasId, p(req, "id"));
    if (!m) return res.status(404).json({ error: "Material not found" });
    const start = Math.max(0, Math.min(Number(req.query.start) || 0, m.content.length));
    const end = Math.max(start, Math.min(Number(req.query.end) || start, m.content.length));
    const windowStart = Math.max(0, start - 900);
    const windowEnd = Math.min(m.content.length, end + 900);
    const page = m.pages.find((pg) => start >= pg.start && start < pg.end)?.page ?? null;
    const at_ms = m.time_map.length > 0 ? timeAt(m.time_map, start) : null;
    res.json({
      material_id: m.id,
      title: m.title,
      kind: m.kind,
      content_chars: m.char_count,
      page,
      at_ms,
      start_char: start,
      end_char: end,
      window_start: windowStart,
      window_end: windowEnd,
      text: m.content.slice(windowStart, windowEnd),
    });
  });

  /** The original recording, so a timestamp citation can play from its moment. */
  app.get("/api/materials/:id/audio", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const m = ownedMaterial(canvasId, p(req, "id"));
    if (!m || m.kind !== "audio") return res.status(404).json({ error: "Recording not found" });
    const audioPath = materialRepo.audioPath(m.id);
    if (!audioPath || !fs.existsSync(audioPath)) return res.status(404).json({ error: "The recording file is missing" });
    const ext = path.extname(audioPath).toLowerCase();
    const types: Record<string, string> = {
      ".mp3": "audio/mpeg",
      ".m4a": "audio/mp4",
      ".wav": "audio/wav",
      ".ogg": "audio/ogg",
      ".flac": "audio/flac",
      ".mp4": "audio/mp4",
      ".webm": "audio/webm",
      ".mov": "audio/quicktime",
      ".mkv": "audio/x-matroska",
    };
    res.type(types[ext] ?? "application/octet-stream");
    res.sendFile(path.resolve(audioPath));
  });

  app.delete("/api/materials/:id", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    if (!ownedMaterial(canvasId, p(req, "id"))) return res.status(404).json({ error: "Material not found" });
    materialRepo.delete(p(req, "id"));
    res.status(204).end();
  });

  /** Explain / summarize / concepts from a material — grounded strictly in its content. */
  app.post("/api/materials/:id/summary", async (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const m = ownedMaterial(canvasId, p(req, "id"));
    if (!m) return res.status(404).json({ error: "Material not found" });
    try {
      const s = (await generateJsonLenient(router, "fast", {
        system:
          'You output ONLY a JSON object. Shape: {"summary": "<max 150 words, strictly from the material>", "key_points": ["<max 6 points from the material>"], "concepts": ["<up to 8 concept names present in the material>"]}',
        prompt: `Material: "${m.title}"\n\n"""\n${m.content.slice(0, 9000)}\n"""`,
        temperature: 0.2,
        maxTokens: 600,
      })) as { summary?: string; key_points?: string[]; concepts?: string[] };
      const out: MaterialSummary = {
        summary: (s.summary ?? "").slice(0, 1500),
        key_points: (s.key_points ?? []).filter((x) => typeof x === "string").slice(0, 6),
        concepts: (s.concepts ?? []).filter((x) => typeof x === "string").slice(0, 8),
      };
      materialRepo.updateMeta(m.id, out); // cached: the Source Explorer lists it without re-calling the LLM
      res.json(out);
    } catch (err) {
      res.status(502).json({ error: `Summarization failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // ---------- concept links (spec §6) ----------
  app.post("/api/canvases/:id/links", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const body = z
      .object({ source: z.string().uuid(), target: z.string().uuid(), label: z.string().max(60).optional() })
      .parse(req.body);
    if (body.source === body.target) return res.status(400).json({ error: "Cannot link a node to itself" });
    if (!ownedNode(canvas.id, body.source) || !ownedNode(canvas.id, body.target)) {
      return res.status(404).json({ error: "Both nodes must belong to this workspace" });
    }
    res.status(201).json(linkRepo.create(canvas.id, body.source, body.target, body.label ?? ""));
  });

  app.delete("/api/links/:id", (req: Request, res: Response) => {
    linkRepo.delete(p(req, "id"));
    res.status(204).end();
  });

  // ---------- on-demand visual for any content (spec §5, §14) ----------
  app.post("/api/visual", async (req: Request, res: Response) => {
    // safeParse, not parse: Express 4 does NOT forward async-handler rejections
    // to the error middleware, so a malformed body (e.g. empty text) would have
    // crashed the whole server process. It must 400 like every other route.
    const parsed = z
      .object({
        node_id: z.string().uuid().optional(),
        question: z.string().max(500).optional(),
        text: z.string().min(1).max(6000),
        kind: z.enum(["diagram", "picture"]).default("diagram"),
        compare: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid visual request", detail: parsed.error.flatten() });
    const body = parsed.data;
    let existing: NodeEntity | undefined;
    if (body.node_id) {
      existing = nodeRepo.get(body.node_id);
      if (!existing) return res.status(404).json({ error: "Node not found" });
    }
    const question = existing?.question ?? body.question ?? "Explain visually";
    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on("close", onClose);
    let block: Awaited<ReturnType<typeof generateVisual>> | Awaited<ReturnType<typeof generatePicture>>;
    try {
      block = body.kind === "picture"
        ? await generatePicture(question, body.text, controller.signal, router)
        : await generateVisual(question, body.text, "quality", controller.signal, router, body.compare === true ? "comparison_table" : undefined);
    } catch (err) {
      // Real failure (no model response / unparseable model output) → 502 with
      // the actionable message. A node with NO usable visual gets an honest
      // persisted "failed" block (the card shows the state after refresh and
      // the Visualize action is the retry path); a previously GOOD visual is
      // never destroyed by a failed regeneration.
      if (controller.signal.aborted) return;
      const failure = { message: err instanceof Error ? err.message : "Visual generation failed", ...(err instanceof PictureGenerationError ? { code: err.code } : {}) };
      if (existing && (!existing.visual || existing.visual.type === "none" || existing.visual.status === "failed")) {
        nodeRepo.update(existing.id, { visual: { type: body.kind === "picture" ? "image" : "none", status: "failed", spec: null, ...(err instanceof PictureGenerationError ? { error: failure } : {}) } });
      }
      return res.status(failure.code === "credits_required" ? 402 : 502).json({ error: failure.message, ...(failure.code ? { code: failure.code } : {}) });
    } finally {
      res.off("close", onClose);
    }
    if (existing) {
      nodeRepo.update(existing.id, { visual: block });
    }
    res.json({ visual: block });
  });

  // ---------- generated media & generation jobs (workspace-owned) ----------
  const publicAsset = (a: MediaAsset) => ({
    id: a.id,
    canvas_id: a.canvas_id,
    kind: a.kind,
    title: a.title,
    mime: a.mime,
    bytes: a.bytes,
    duration_ms: a.duration_ms,
    meta: a.meta,
    created_at: a.created_at,
  });

  /** Create an explainer video from ONE completed answer or ONE ready lesson in this workspace. */
  app.post("/api/canvases/:id/videos", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const parsed = CreateVideoRequest.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid video request", detail: parsed.error.flatten() });

    let targetId: string;
    if (parsed.data.lesson_id) {
      const lesson = courseRepo.getLesson(canvas.id, parsed.data.lesson_id);
      if (!lesson) return res.status(404).json({ error: "The lesson is not in this workspace" });
      if (lesson.status !== "ready" || !lesson.content) {
        return res.status(400).json({ error: "Generate the lesson first, then turn it into a video" });
      }
      targetId = lesson.id;
    } else {
      const node = ownedNode(canvas.id, parsed.data.node_id);
      if (!node) return res.status(404).json({ error: "The source answer is not in this workspace" });
      if (node.status !== "complete" || !node.answer_text.trim()) {
        return res.status(400).json({ error: "Pick a completed answer to turn into a video" });
      }
      targetId = node.id;
    }

    // One render at a time per source: a double click must not queue two videos.
    const existing = jobRepo
      .listForCanvas(canvas.id)
      .find((j) => {
        if (j.kind !== VIDEO_EXPLAIN_KIND || (j.state !== "queued" && j.state !== "running")) return false;
        const payload = j.payload as { node_id?: string; lesson_id?: string } | null;
        return parsed.data.lesson_id ? payload?.lesson_id === targetId : payload?.node_id === targetId;
      });
    if (existing) return res.status(202).json({ job: existing, deduped: true });
    const job = jobRepo.create({
      id: crypto.randomUUID(),
      canvas_id: canvas.id,
      kind: VIDEO_EXPLAIN_KIND,
      target_id: targetId,
      payload: { node_id: parsed.data.node_id, lesson_id: parsed.data.lesson_id, focus: parsed.data.focus, language: contentLanguage(canvas.id) },
    });
    res.status(202).json({ job });
  });

  /** Create a two-speaker episode from ONE completed answer or ready lesson. */
  app.post("/api/canvases/:id/podcasts", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const parsed = CreatePodcastRequest.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid podcast request", detail: parsed.error.flatten() });

    let targetId: string;
    if (parsed.data.lesson_id) {
      const lesson = courseRepo.getLesson(canvas.id, parsed.data.lesson_id);
      if (!lesson) return res.status(404).json({ error: "The lesson is not in this workspace" });
      if (lesson.status !== "ready" || !lesson.content) {
        return res.status(400).json({ error: "Generate the lesson first, then make a podcast from it" });
      }
      targetId = lesson.id;
    } else {
      const node = ownedNode(canvas.id, parsed.data.node_id);
      if (!node) return res.status(404).json({ error: "The source answer is not in this workspace" });
      if (node.status !== "complete" || !node.answer_text.trim()) {
        return res.status(400).json({ error: "Pick a completed answer to turn into a podcast" });
      }
      targetId = node.id;
    }

    const existing = jobRepo
      .listForCanvas(canvas.id)
      .find((j) => {
        if (j.kind !== PODCAST_GENERATE_KIND || (j.state !== "queued" && j.state !== "running")) return false;
        const payload = j.payload as { node_id?: string; lesson_id?: string } | null;
        return parsed.data.lesson_id ? payload?.lesson_id === targetId : payload?.node_id === targetId;
      });
    if (existing) return res.status(202).json({ job: existing, deduped: true });
    const job = jobRepo.create({
      id: crypto.randomUUID(),
      canvas_id: canvas.id,
      kind: PODCAST_GENERATE_KIND,
      target_id: targetId,
      payload: { node_id: parsed.data.node_id, lesson_id: parsed.data.lesson_id, focus: parsed.data.focus, language: contentLanguage(canvas.id) },
    });
    res.status(202).json({ job });
  });

  // ---------- courses & lessons (P0.3/P0.4) --------------------------------
  /** Draft a plan. Nothing is saved until the learner approves it. */
  app.post("/api/canvases/:id/courses/plan", async (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    const body = CoursePlanRequest.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: "Invalid plan request", detail: body.error.flatten() });
    const source = body.data.source_id ? ownedMaterial(canvasId, body.data.source_id) : undefined;
    if (body.data.source_id && !source) return res.status(404).json({ error: "That source is not in this workspace" });
    const grounding = await buildCourseGrounding(
      canvasId,
      source?.id ?? null,
      { materials: materialRepo, nodes: nodeRepo, chunks: chunkRepo, embedder },
      body.data.topic?.trim() || "the main ideas in this workspace",
    );
    if (!grounding.text.trim() && !body.data.topic?.trim()) {
      return res.status(400).json({ error: "Finish an answer or add a source first, or describe what you want to learn" });
    }
    // A free remote model can take minutes or hang. Bound it, and stop the model
    // call when the learner closes the panel (the browser drops the request).
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120_000);
    res.on("close", () => ctrl.abort());
    try {
      const raw = await router.generateJsonWithRetry("quality", {
        system: COURSE_PLAN_SYSTEM,
        prompt: coursePlanPrompt({ topic: body.data.topic?.trim(), grounding: grounding.text }) + `\n\n${languageDirective(contentLanguage(canvasId))}`,
        temperature: 0.6,
        maxTokens: 1400,
        abort: ctrl.signal,
      });
      const plan = CoursePlan.safeParse(raw);
      if (!plan.success) return res.status(422).json({ error: "The model's plan didn't match the expected shape — try again" });
      if (coursePlanLessonCount(plan.data) > MAX_COURSE_LESSONS) {
        return res.status(422).json({ error: `That plan had more than ${MAX_COURSE_LESSONS} lessons — narrow the subject and try again` });
      }
      res.json({ plan: plan.data, grounding_chars: grounding.text.length });
    } catch (err) {
      if (res.headersSent || res.destroyed) return;
      const aborted = err instanceof Error && /abort/i.test(err.name + err.message);
      res.status(aborted ? 504 : 502).json({
        error: aborted ? "The plan took too long or was cancelled. Try again, or pick a local model in Settings." : err instanceof Error ? err.message : "Could not draft a plan",
      });
    } finally {
      clearTimeout(timer);
    }
  });

  /** Approve a (possibly edited) plan and create the course shell. */
  app.post("/api/canvases/:id/courses", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    const body = CreateCourseRequest.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: "Invalid course", detail: body.error.flatten() });
    if (coursePlanLessonCount(body.data.plan) > MAX_COURSE_LESSONS) {
      return res.status(400).json({ error: `A course can hold at most ${MAX_COURSE_LESSONS} lessons` });
    }
    const sourceId = body.data.source_id ?? null;
    if (sourceId && !ownedMaterial(canvasId, sourceId)) {
      return res.status(404).json({ error: "That source is not in this workspace" });
    }
    const course = courseRepo.create(canvasId, crypto.randomUUID(), body.data.plan, sourceId);
    res.status(201).json({ course });
  });

  app.get("/api/canvases/:id/courses", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    res.json({ courses: courseRepo.list(canvasId) });
  });

  /** One course, with modules, lessons and progress — always inside one workspace. */
  /** Portable course package (P2.1): plan, lesson content, cited sources and media in one zip. */
  app.get("/api/courses/:id/package", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const course = courseRepo.get(canvasId, p(req, "id"));
    if (!course) return res.status(404).json({ error: "Course not found" });
    const lessons = course.modules.flatMap((m) => m.lessons);
    const usedMaterialIds = new Set<string>();
    if (course.source_id) usedMaterialIds.add(course.source_id);
    for (const lesson of lessons) for (const id of collectMaterialIds(lesson.content)) usedMaterialIds.add(id);

    const sources = [...usedMaterialIds]
      .map((id) => materialRepo.get(id))
      .filter((m): m is NonNullable<typeof m> => !!m && m.canvas_id === canvasId)
      .map((m) => ({
        id: m.id,
        kind: m.kind,
        title: m.title,
        content: m.content.slice(0, 400_000),
        char_count: m.char_count,
        summary: m.summary,
        key_points: m.key_points,
        concepts: m.concepts,
        pages: m.pages,
        time_map: m.time_map,
      }));

    const files: { name: string; data: Buffer }[] = [];
    const media = mediaRepo
      .listForCanvas(canvasId)
      .filter((asset) => asset.meta?.course_id === course.id)
      .map((asset) => {
        const abs = mediaStore.abs(asset.path);
        if (!fs.existsSync(abs)) return null;
        const ext = path.extname(asset.path) || ".bin";
        const file = `media/${asset.id}${ext}`;
        files.push({ name: file, data: fs.readFileSync(abs) });
        return {
          id: asset.id,
          kind: asset.kind,
          title: asset.title,
          mime: asset.mime,
          bytes: asset.bytes,
          duration_ms: asset.duration_ms,
          meta: asset.meta ?? {},
          file,
        };
      })
      .filter((m): m is NonNullable<typeof m> => !!m);

    const manifest = {
      format: "ponder-course-package" as const,
      version: 1 as const,
      exported_at: new Date().toISOString(),
      course: {
        title: course.title,
        goal: course.goal,
        status: course.status === "draft" ? "draft" : "ready",
        modules: course.modules.map((m) => ({
          title: m.title,
          lessons: m.lessons.map((l) => ({
            id: l.id,
            title: l.title,
            objective: l.objective,
            est_minutes: l.est_minutes,
            status: l.status === "ready" ? ("ready" as const) : ("planned" as const),
            content: l.content ?? null,
          })),
        })),
      },
      sources,
      media,
    };
    const zip = writeZip([{ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest)) }, ...files]);
    const slug = course.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "course";
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${slug}-ponder-course.zip"`);
    res.send(zip);
  });

  /** Import a package into one workspace. Duplicate course titles are skipped, never overwritten. */
  app.post("/api/course-packages/import", (req: Request, res: Response) => {
    const parsed = CoursePackageImport.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid package upload", detail: parsed.error.flatten() });
    const canvasId = parsed.data.canvas_id;
    if (!canvasRepo.get(canvasId)) return res.status(404).json({ error: "Canvas not found" });
    const bytes = Buffer.from(parsed.data.content_base64, "base64");
    if (bytes.length > 150_000_000) return res.status(400).json({ error: "Package too large (max 150 MB)" });
    let entries: Map<string, Buffer>;
    try {
      entries = readZip(bytes);
    } catch (e) {
      return res.status(400).json({ error: e instanceof Error ? e.message : "Not a zip package" });
    }
    const rawManifest = entries.get("manifest.json");
    if (!rawManifest) return res.status(400).json({ error: "Package is missing manifest.json" });
    let json: unknown;
    try {
      json = JSON.parse(rawManifest.toString("utf8"));
    } catch {
      return res.status(400).json({ error: "manifest.json is not valid JSON" });
    }
    const manifest = CoursePackageManifest.safeParse(json);
    if (!manifest.success) return res.status(400).json({ error: "This is not a Ponder course package", detail: manifest.error.flatten() });
    const data = manifest.data;

    if (courseRepo.list(canvasId).some((c) => c.title.toLowerCase() === data.course.title.toLowerCase())) {
      return res.status(409).json({ error: "skipped", reason: `A course called "${data.course.title}" already exists in this workspace` });
    }

    const idMap = new Map<string, string>();
    const existingSources = materialRepo.listForCanvas(canvasId);
    let sourcesImported = 0;
    for (const source of data.sources) {
      const kind = MaterialKind.safeParse(source.kind);
      if (!kind.success) continue;
      const existing = existingSources.find((m) => m.title === source.title && m.char_count === source.char_count);
      if (existing) {
        idMap.set(source.id, existing.id);
        continue;
      }
      const id = crypto.randomUUID();
      materialRepo.insert({
        id,
        canvas_id: canvasId,
        kind: kind.data,
        title: source.title.slice(0, 160),
        content: source.content,
        char_count: source.char_count,
        summary: source.summary,
        key_points: source.key_points,
        concepts: source.concepts,
        pages: source.pages,
        time_map: source.time_map,
        indexed_at: null,
        chunk_count: 0,
        created_at: Date.now(),
      });
      idMap.set(source.id, id);
      sourcesImported += 1;
    }

    const plan = planFromPackage(data.course.modules, data.course.title, data.course.goal);
    const created = courseRepo.create(canvasId, crypto.randomUUID(), plan, null);
    if (data.course.status === "ready") courseRepo.setStatus(canvasId, created.id, "active");
    idMap.set(created.id, created.id);
    const newLessons = created.modules.flatMap((m) => m.lessons);
    const oldLessons = data.course.modules.flatMap((m) => m.lessons);
    oldLessons.forEach((old, i) => {
      if (old.id && newLessons[i]) idMap.set(old.id, newLessons[i]!.id);
    });
    oldLessons.forEach((old, i) => {
      const target = newLessons[i];
      if (!target) return;
      const content = old.content ? remapIds(old.content, idMap) : null;
      courseRepo.setLesson(canvasId, target.id, {
        status: old.status === "ready" && content ? "ready" : "planned",
        content: content as never,
      });
    });

    let mediaImported = 0;
    for (const item of data.media) {
      const file = entries.get(item.file);
      if (!file) continue;
      const id = crypto.randomUUID();
      const ext = path.extname(item.file) || ".bin";
      const { relPath, bytes: size } = mediaStore.write(canvasId, id, ext, file);
      const meta = remapIds(item.meta ?? {}, idMap);
      const asset: MediaAsset = {
        id,
        canvas_id: canvasId,
        kind: item.kind as MediaAsset["kind"],
        title: item.title,
        mime: item.mime,
        bytes: size,
        duration_ms: item.duration_ms,
        path: relPath,
        meta: { ...meta, course_id: created.id },
        created_at: Date.now(),
      };
      mediaRepo.insert(asset);
      mediaImported += 1;
    }

    res.status(201).json({
      imported: true,
      course_id: created.id,
      title: created.title,
      lessons: newLessons.length,
      sources: sourcesImported,
      media: mediaImported,
    });
  });

  app.get("/api/courses/:id", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const course = courseRepo.get(canvasId, p(req, "id"));
    if (!course) return res.status(404).json({ error: "Course not found in this workspace" });
    res.json({ course });
  });

  /** Trace lessons written before citations existed (prose is never rewritten). */
  app.post("/api/canvases/:id/citations/backfill", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    const body = z
      .object({ course_id: z.string().uuid().optional(), force: z.boolean().optional() })
      .safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: "Invalid backfill request", detail: body.error.flatten() });
    if (body.data.course_id && !courseRepo.get(canvasId, body.data.course_id)) {
      return res.status(404).json({ error: "Course not found in this workspace" });
    }
    const existing = jobRepo
      .listForCanvas(canvasId)
      .find((j) => j.kind === BACKFILL_CITATIONS_KIND && (j.state === "queued" || j.state === "running"));
    if (existing) return res.status(202).json({ job: existing, deduped: true });
    const job = jobRepo.create({
      id: crypto.randomUUID(),
      canvas_id: canvasId,
      kind: BACKFILL_CITATIONS_KIND,
      target_id: body.data.course_id ?? null,
      payload: { course_id: body.data.course_id, force: body.data.force === true, language: contentLanguage(canvasId) },
    });
    res.status(202).json({ job });
  });

  /** A short explanation for a concept the learner just missed. */
  app.post("/api/canvases/:id/remedials", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    const body = CreateRemedialRequest.safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: "Invalid remedial request", detail: body.error.flatten() });
    const lesson = courseRepo.getLesson(canvasId, body.data.lesson_id);
    if (!lesson) return res.status(404).json({ error: "Lesson not found in this workspace" });

    const cached = remedialRepo.latest(canvasId, lesson.id, body.data.concept);
    if (cached) return res.json({ remedial: cached, cached: true });

    const existing = jobRepo
      .listForCanvas(canvasId)
      .find(
        (j) =>
          j.kind === REMEDIAL_JOB_KIND &&
          (j.state === "queued" || j.state === "running") &&
          (j.payload as { lesson_id?: string; concept?: string }).lesson_id === lesson.id &&
          conceptKey((j.payload as { concept?: string }).concept ?? "") === conceptKey(body.data.concept),
      );
    if (existing) return res.status(202).json({ job: existing, deduped: true });

    const job = jobRepo.create({
      id: crypto.randomUUID(),
      canvas_id: canvasId,
      kind: REMEDIAL_JOB_KIND,
      target_id: lesson.id,
      payload: { lesson_id: lesson.id, concept: conceptKey(body.data.concept) },
    });
    res.status(202).json({ job });
  });

  /** The latest saved explanation for one concept, or 404 (never a fabricated one). */
  app.get("/api/canvases/:id/remedials", (req: Request, res: Response) => {
    const canvasId = pathCanvas(req, res);
    if (!canvasId) return;
    const lessonId = typeof req.query.lesson_id === "string" ? req.query.lesson_id : "";
    const concept = typeof req.query.concept === "string" ? req.query.concept.trim().slice(0, 80) : "";
    if (!lessonId || !concept) return res.status(400).json({ error: "lesson_id and concept are required" });
    if (!courseRepo.getLesson(canvasId, lessonId)) {
      return res.status(404).json({ error: "Lesson not found in this workspace" });
    }
    const remedial = remedialRepo.latest(canvasId, lessonId, concept);
    if (!remedial) return res.status(404).json({ error: "No explanation saved for this concept yet" });
    res.json({ remedial });
  });

  /** Citation audit: which lesson blocks trace to a real passage, and which do not. */
  app.get("/api/courses/:id/citations", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const course = courseRepo.get(canvasId, p(req, "id"));
    if (!course) return res.status(404).json({ error: "Course not found in this workspace" });

    const materials = new Map<string, { title: string; citations: number }>();
    let blocks = 0;
    let cited = 0;
    const lessons = course.modules.flatMap((module) =>
      module.lessons.map((lesson) => {
        const content = lesson.content;
        const teaching = content ? content.blocks.filter((b) => b.type !== "check").length : 0;
        const citedIndexes = new Set(
          (content?.citations ?? [])
            .filter((c) => content?.blocks[c.block_index] && content.blocks[c.block_index]!.type !== "check")
            .map((c) => c.block_index),
        );
        blocks += teaching;
        cited += citedIndexes.size;
        for (const c of content?.citations ?? []) {
          if (!citedIndexes.has(c.block_index)) continue;
          const entry = materials.get(c.citation.material_id) ?? { title: c.citation.material_title, citations: 0 };
          entry.citations++;
          materials.set(c.citation.material_id, entry);
        }
        return {
          lesson_id: lesson.id,
          title: lesson.title,
          total_blocks: teaching,
          cited_blocks: citedIndexes.size,
          unsourced_blocks: Math.max(0, teaching - citedIndexes.size),
        };
      }),
    );

    res.json({
      course_id: course.id,
      title: course.title,
      lessons,
      totals: { blocks, cited, unsourced: Math.max(0, blocks - cited) },
      materials: [...materials.entries()].map(([material_id, m]) => ({ material_id, title: m.title, citations: m.citations })),
    });
  });

  /** Edit a plan before anything has been generated. */
  app.patch("/api/courses/:id", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const body = CoursePlan.safeParse((req.body ?? {}).plan);
    if (!body.success) return res.status(400).json({ error: "Invalid plan", detail: body.error.flatten() });
    if (coursePlanLessonCount(body.data) > MAX_COURSE_LESSONS) {
      return res.status(400).json({ error: `A course can hold at most ${MAX_COURSE_LESSONS} lessons` });
    }
    const result = courseRepo.editPlan(canvasId, p(req, "id"), body.data);
    if (result === "not_found") return res.status(404).json({ error: "Course not found in this workspace" });
    if (result === "locked") return res.status(409).json({ error: "This course already has lessons; edit them individually" });
    res.json({ course: result });
  });

  /** Queue generation for every pending lesson in the course. */
  app.post("/api/courses/:id/generate", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const course = courseRepo.get(canvasId, p(req, "id"));
    if (!course) return res.status(404).json({ error: "Course not found in this workspace" });
    const pending = courseRepo.pendingLessons(canvasId, course.id);
    if (pending.length === 0) return res.status(400).json({ error: "Every lesson in this course is already written" });
    const existing = jobRepo
      .listForCanvas(canvasId)
      .find(
        (j) =>
          j.kind === COURSE_GENERATE_KIND &&
          (j.state === "queued" || j.state === "running") &&
          (j.payload as { course_id?: string } | null)?.course_id === course.id,
      );
    if (existing) return res.status(202).json({ job: existing, deduped: true });
    const job = jobRepo.create({ id: crypto.randomUUID(), canvas_id: canvasId, kind: COURSE_GENERATE_KIND, target_id: course.id, payload: { course_id: course.id, language: contentLanguage(canvasId) } });
    res.status(202).json({ job });
  });

  app.delete("/api/courses/:id", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    if (!courseRepo.delete(canvasId, p(req, "id"))) return res.status(404).json({ error: "Course not found in this workspace" });
    res.status(204).end();
  });

  app.get("/api/lessons/:id", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const lesson = courseRepo.getLesson(canvasId, p(req, "id"));
    if (!lesson) return res.status(404).json({ error: "Lesson not found in this workspace" });
    const denied = lessonLock(canvasId, lesson);
    if (denied) return res.status(403).json(denied);
    res.json({ lesson });
  });

  /** Access map for a course: which lessons sit behind an unfinished prerequisite. */
  app.get("/api/courses/:id/access", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const course = courseRepo.get(canvasId, p(req, "id"));
    if (!course) return res.status(404).json({ error: "Course not found in this workspace" });
    res.json({ course_id: course.id, lessons: courseRepo.accessFor(canvasId, course.id) });
  });

  /** Explicit override: the learner chose to open a locked lesson anyway. */
  app.post("/api/lessons/:id/unlock", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const lesson = courseRepo.getLesson(canvasId, p(req, "id"));
    if (!lesson) return res.status(404).json({ error: "Lesson not found in this workspace" });
    if (!courseRepo.unlockLesson(canvasId, lesson.id)) {
      return res.status(404).json({ error: "Lesson not found in this workspace" });
    }
    res.json({ lesson_id: lesson.id, unlocked: true });
  });

  /** Why this lesson exists: derived from the plan, completeness and citations only. */
  app.get("/api/lessons/:id/rationale", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const lesson = courseRepo.getLesson(canvasId, p(req, "id"));
    if (!lesson) return res.status(404).json({ error: "Lesson not found in this workspace" });
    const course = courseRepo.get(canvasId, lesson.course_id);
    if (!course) return res.status(404).json({ error: "Course not found in this workspace" });
    const all = courseRepo.allLessons(canvasId, course.id);
    res.json(buildLessonRationale(course, lesson, all));
  });

  /** Which lesson to revisit for a concept the learner just missed. */
  app.get("/api/lessons/:id/remediation", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const lesson = courseRepo.getLesson(canvasId, p(req, "id"));
    if (!lesson) return res.status(404).json({ error: "Lesson not found in this workspace" });
    const concept = typeof req.query.concept === "string" ? req.query.concept.trim().slice(0, 80) : "";
    if (!concept) return res.status(400).json({ error: "concept is required" });
    const course = courseRepo.get(canvasId, lesson.course_id);
    if (!course) return res.status(404).json({ error: "Course not found in this workspace" });
    res.json(
      planRemediation({
        course,
        all: courseRepo.allLessons(canvasId, course.id),
        current: lesson,
        concept,
        mastery: conceptMasteryRepo.get(canvasId, conceptKey(concept)),
      }),
    );
  });

  /** Write (or rewrite) one lesson on its own. */
  app.post("/api/lessons/:id/generate", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const lesson = courseRepo.getLesson(canvasId, p(req, "id"));
    if (!lesson) return res.status(404).json({ error: "Lesson not found in this workspace" });
    const existing = jobRepo
      .listForCanvas(canvasId)
      .find(
        (j) =>
          j.kind === LESSON_GENERATE_KIND &&
          (j.state === "queued" || j.state === "running") &&
          (j.payload as { lesson_id?: string } | null)?.lesson_id === lesson.id,
      );
    if (existing) return res.status(202).json({ job: existing, deduped: true });
    const job = jobRepo.create({ id: crypto.randomUUID(), canvas_id: canvasId, kind: LESSON_GENERATE_KIND, target_id: lesson.id, payload: { lesson_id: lesson.id, language: contentLanguage(canvasId) } });
    res.status(202).json({ job });
  });

  /** Mark a lesson finished (writes progress for THIS workspace only). */
  app.post("/api/lessons/:id/complete", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const lesson = courseRepo.getLesson(canvasId, p(req, "id"));
    if (!lesson) return res.status(404).json({ error: "Lesson not found in this workspace" });
    if (lesson.status !== "ready") return res.status(400).json({ error: "Read the lesson before completing it" });
    const denied = lessonLock(canvasId, lesson);
    if (denied) return res.status(403).json(denied);
    const kind = (req.body ?? {}).read_only === true ? "read" : "complete";
    courseRepo.markProgress(canvasId, lesson.id, kind);
    const completion = courseRepo.courseCompletion(canvasId, lesson.course_id);
    if (completion.total > 0 && completion.done >= completion.total) {
      courseRepo.setStatus(canvasId, lesson.course_id, "completed");
    }
    res.json({ lesson: courseRepo.getLesson(canvasId, lesson.id), completion });
  });

  /** WebVTT captions for a generated video (same workspace only). */
  app.get("/api/media/:id/captions", (req: Request, res: Response) => {
    const asset = mediaRepo.get(p(req, "id"));
    const canvasId = canvasIdParam(req);
    if (!asset || !canvasId || asset.canvas_id !== canvasId) return res.status(404).json({ error: "Media not found" });
    const rel = typeof asset.meta.caption_path === "string" ? asset.meta.caption_path : null;
    if (!rel) return res.status(404).json({ error: "This asset has no captions" });
    try {
      res.setHeader("Content-Type", "text/vtt; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.send(mediaStore.read(rel));
    } catch {
      res.status(410).json({ error: "The caption file is no longer on disk" });
    }
  });

  app.get("/api/canvases/:id/media", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    res.json(mediaRepo.listForCanvas(canvas.id).map(publicAsset));
  });

  /**
   * Stream one asset. The asset row owns the workspace, so the caller must name
   * that workspace too — a foreign id is a 404, never a cross-workspace read.
   */
  app.get("/api/media/:id", (req: Request, res: Response) => {
    const asset = mediaRepo.get(p(req, "id"));
    const canvasId = canvasIdParam(req);
    if (!asset || !canvasId || asset.canvas_id !== canvasId) {
      return res.status(404).json({ error: "Media not found" });
    }
    const abs = mediaStore.abs(asset.path);
    if (!fs.existsSync(abs)) return res.status(410).json({ error: "This file is no longer on disk" });
    const stat = fs.statSync(abs);
    const filename = (asset.title || asset.id).replace(/[^\w.-]+/g, "-").slice(0, 80);
    res.setHeader("Content-Type", asset.mime);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader(
      "Content-Disposition",
      `${req.query.download === "1" ? "attachment" : "inline"}; filename="${filename}${path.extname(abs)}"`,
    );
    const range = req.headers.range;
    if (typeof range === "string") {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
        if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < stat.size) {
          res.status(206);
          res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
          res.setHeader("Content-Length", end - start + 1);
          createReadStream(abs, { start, end }).pipe(res);
          return;
        }
      }
    }
    res.setHeader("Content-Length", stat.size);
    createReadStream(abs).pipe(res);
  });

  app.delete("/api/media/:id", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const asset = mediaRepo.get(p(req, "id"));
    if (!asset || asset.canvas_id !== canvasId) return res.status(404).json({ error: "Media not found" });
    mediaRepo.delete(asset.id);
    mediaStore.remove(asset.path);
    res.status(204).end();
  });

  app.get("/api/jobs", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    res.json(jobRepo.listForCanvas(canvasId));
  });

  app.get("/api/jobs/:id", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const job = jobRepo.get(p(req, "id"));
    if (!job || job.canvas_id !== canvasId) return res.status(404).json({ error: "Job not found" });
    res.json(job);
  });

  app.post("/api/jobs/:id/cancel", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const job = jobRepo.get(p(req, "id"));
    if (!job || job.canvas_id !== canvasId) return res.status(404).json({ error: "Job not found" });
    if (job.state !== "queued" && job.state !== "running") return res.json(job);
    jobs.cancel(job.id);
    res.json(jobRepo.get(job.id));
  });

  app.post("/api/jobs/:id/retry", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const job = jobRepo.get(p(req, "id"));
    if (!job || job.canvas_id !== canvasId) return res.status(404).json({ error: "Job not found" });
    const requeued = jobRepo.requeue(job.id);
    if (!requeued) return res.status(409).json({ error: "Only a failed or cancelled job can be retried" });
    res.json(requeued);
  });

  // ---------- artifacts (roadmap) — generated STRICTLY from this canvas's real Q&A ----------
  app.post("/api/canvases/:id/artifacts", async (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const body = z.object({ kind: z.enum(["study_guide", "research_brief", "timeline", "flashcard_deck"]) }).parse(req.body);
    const nodes = nodeRepo.listByCanvas(canvas.id).filter((n) => n.status === "complete" && n.branch_origin !== "regenerate");
    if (nodes.length === 0) return res.status(400).json({ error: "This canvas has no completed answers to build from yet" });
    const qa = nodes
      .map((n) => `Q: ${n.question}\nA: ${n.answer_text}${n.key_terms.length ? `\nKey terms: ${n.key_terms.join(", ")}` : ""}`)
      .join("\n\n")
      .slice(0, 14000);
    try {
      const raw = (await generateJsonLenient(router, "fast", {
        system: ARTIFACT_SYSTEMS[body.kind],
        prompt: artifactPrompt(body.kind, qa),
        temperature: 0.3,
        maxTokens: 1400,
      })) as { title?: string };
      const content = ArtifactContent.safeParse(raw);
      if (!content.success || content.data.kind !== body.kind) {
        return res.status(502).json({ error: "The model's artifact didn't match the expected shape — try again" });
      }
      const artifact: Artifact = {
        id: crypto.randomUUID(),
        canvas_id: canvas.id,
        kind: body.kind,
        title: (raw.title ?? `${body.kind} · ${canvas.title}`).slice(0, 120),
        content: content.data,
        node_count: nodes.length,
        created_at: Date.now(),
      };
      artifactRepo.insert(artifact);
      res.status(201).json(artifact);
    } catch (err) {
      res.status(502).json({ error: `Artifact generation failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.get("/api/canvases/:id/artifacts", (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    res.json(artifactRepo.forCanvas(canvas.id));
  });

  /** Audio recap (roadmap 5): a short spoken summary of a canvas's real Q&A. Free-form prose, not JSON. */
  app.post("/api/canvases/:id/recap", async (req: Request, res: Response) => {
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const nodes = nodeRepo.listByCanvas(canvas.id).filter((n) => n.status === "complete" && n.branch_origin !== "regenerate");
    if (nodes.length === 0) return res.status(400).json({ error: "This canvas has no completed answers to recap yet" });
    const qa = nodes
      .map((n) => `Q: ${n.question}\nA: ${n.answer_text}${n.key_terms.length ? `\nKey terms: ${n.key_terms.join(", ")}` : ""}`)
      .join("\n\n")
      .slice(0, 10000);
    try {
      const { text, provider, model } = await router.generateWithFailover("fast", {
        system: RECAP_SYSTEM,
        prompt: recapPrompt(qa),
        temperature: 0.4,
        maxTokens: 400,
      });
      const recap = text.replace(/\[\[|\]\]|\*|`|#+\s/g, "").replace(/\s+/g, " ").trim();
      if (!recap) return res.status(502).json({ error: "The recap came back empty — try again" });
      res.status(201).json({ text: recap, model_used: `${provider}:${model}`, node_count: nodes.length });
    } catch (err) {
      res.status(502).json({ error: `Recap generation failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.delete("/api/artifacts/:id", (req: Request, res: Response) => {
    artifactRepo.delete(p(req, "id"));
    res.status(204).end();
  });

  /** Import a flashcard deck into the FSRS review queue (one card per flashcard, idempotent per concept). */
  app.post("/api/artifacts/:id/import-cards", (req: Request, res: Response) => {
    const a = artifactRepo.get(p(req, "id"));
    if (!a) return res.status(404).json({ error: "Artifact not found" });
    if (a.content.kind !== "flashcard_deck") return res.status(400).json({ error: "Only flashcard decks can be imported into review" });
    const existing = new Set(cardRepo.list(a.canvas_id).map((c) => c.concept.trim().toLowerCase()));
    let added = 0;
    const now = Date.now();
    for (const card of a.content.cards) {
      const key = card.concept.trim().toLowerCase();
      if (existing.has(key)) continue;
      existing.add(key);
      cardRepo.insert({
        id: crypto.randomUUID(),
        node_id: null,
        canvas_id: a.canvas_id,
        concept: card.concept.slice(0, 80),
        explanation: card.explanation.slice(0, 400),
        example: card.example.slice(0, 200),
        source: a.title,
        notes: "",
        due_at: now + 86_400_000,
        times_reviewed: 0,
        last_reviewed_at: null,
        created_at: now,
      });
      added++;
    }
    res.json({ added, total: a.content.cards.length });
  });

  // ---------- learning stats (spec §19) ----------
  app.get("/api/learning-stats", (req: Request, res: Response) => {
    // Optional scope: with canvas_id the numbers describe that workspace only.
    const raw = typeof req.query.canvas_id === "string" ? req.query.canvas_id : null;
    if (raw && !canvasRepo.get(raw)) return res.status(404).json({ error: "Canvas not found" });
    res.json(statsRepo.learning(raw ?? undefined));
  });

  // ---------- workspace concept graph (P1.4) — derived from lessons, sources and answers ----------
  function conceptGraphFor(req: Request, res: Response) {
    const canvasId = req.params.id || (typeof req.query.canvas_id === "string" ? req.query.canvas_id : "");
    if (!canvasId) {
      res.status(400).json({ error: "canvas_id is required - every request belongs to one workspace" });
      return;
    }
    const canvas = canvasRepo.get(canvasId);
    if (!canvas) {
      res.status(404).json({ error: "Canvas not found" });
      return;
    }
    const courses = courseRepo.graphCourses(canvasId);
    const courseId = typeof req.query.course_id === "string" && req.query.course_id ? req.query.course_id : null;
    const moduleId = typeof req.query.module_id === "string" && req.query.module_id ? req.query.module_id : null;

    if (courseId && !courses.some((c) => c.id === courseId)) {
      res.status(404).json({ error: "Course not found in this workspace" });
      return;
    }
    if (moduleId) {
      const course = courses.find((c) => c.modules.some((m) => m.id === moduleId));
      if (!course || (courseId && course.id !== courseId)) {
        res.status(404).json({ error: "Module not found in this workspace" });
        return;
      }
    }

    const graph = buildConceptGraph({
      canvas: { id: canvas.id, title: canvas.title },
      courses,
      sources: materialRepo.list(canvasId).map((m) => ({ id: m.id, title: m.title, concepts: m.concepts })),
      nodes: nodeRepo
        .listByCanvas(canvasId)
        .filter((n) => n.status === "complete")
        .map((n) => ({ id: n.id, title: n.title || n.question, key_terms: n.key_terms })),
      prerequisites: courseRepo.allPrerequisites(canvasId),
      courseId,
      moduleId,
    });
    res.json(graph);
  }

  app.get("/api/canvases/:id/concept-graph", conceptGraphFor);

  // Backward-compatible alias: same derived data, legacy flat shape. Kept for the
  // older clients and isolation tests; new UI reads the scoped route above.
  app.get("/api/knowledge-graph", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const canvas = canvasRepo.get(canvasId)!;
    const graph = buildConceptGraph({
      canvas: { id: canvas.id, title: canvas.title },
      courses: courseRepo.graphCourses(canvasId),
      sources: materialRepo.list(canvasId).map((m) => ({ id: m.id, title: m.title, concepts: m.concepts })),
      nodes: nodeRepo
        .listByCanvas(canvasId)
        .filter((n) => n.status === "complete")
        .map((n) => ({ id: n.id, title: n.title || n.question, key_terms: n.key_terms })),
      prerequisites: courseRepo.allPrerequisites(canvasId),
    });
    res.json({
      concepts: graph.concepts.map((c) => {
        const source = c.evidence.find((e) => e.kind === "node");
        return {
          id: c.id,
          label: c.label,
          weight: c.weight,
          canvas_id: canvas.id,
          canvas_title: canvas.title,
          node_id: source?.node_id ?? null,
        };
      }),
      edges: graph.edges.map((e) => ({ from: e.from, to: e.to, kind: e.kind === "prerequisite" ? "parent" : "related" })),
    });
  });

  // ---------- exam simulation (research-spec §19) — real questions, real scoring ----------
  app.post("/api/exam/generate", async (req: Request, res: Response) => {
    // safeParse, not parse: Express 4 does not forward async-handler rejections,
    // so a missing canvas_id must be a 400 here, never a process-level throw.
    const parsedExam = ExamRequest.safeParse(req.body ?? {});
    if (!parsedExam.success) {
      return res.status(400).json({ error: "Invalid exam request", detail: parsedExam.error.flatten() });
    }
    const body = parsedExam.data;
    if (!canvasRepo.get(body.canvas_id)) return res.status(404).json({ error: "Canvas not found" });
    const completed = nodeRepo.listByCanvas(body.canvas_id).filter((n) => n.status === "complete");
    if (!completed.length) return res.status(400).json({ error: "Explore something first — an exam needs real material" });

    // Weight topics by known weak spots so the exam targets what needs work.
    const weak = new Set(practiceRepo.weakConcepts(body.canvas_id, 5).map((w) => w.concept.toLowerCase()));
    const ordered = [...completed].sort((a, b) => {
      const aw = weak.has((a.title || a.question).toLowerCase()) ? 1 : 0;
      const bw = weak.has((b.title || b.question).toLowerCase()) ? 1 : 0;
      return bw - aw;
    });

    const picked: NodeEntity[] = [];
    for (let i = 0; i < ordered.length && picked.length < 3; i++) picked.push(ordered[i]!);
    const per = Math.max(1, Math.ceil(body.count / picked.length));

    const questions: { id: string; exercise: unknown; topic: string }[] = [];
    for (const node of picked) {
      const material = node.material_id
        ? (() => {
            const m = ownedMaterial(body.canvas_id, node.material_id);
            return m ? `${m.title}\n${m.content.slice(0, 2000)}` : "";
          })()
        : `Q: ${node.question}\nA: ${node.answer_text.slice(0, 1500)}`;
      try {
        const r = (await generateJsonLenient(router, "fast", {
          system:
            'You output ONLY a JSON object. Shape: {"exercises": [<exercise objects>]}. Each exercise is one of: {"type":"multiple_choice","question":"...","options":["...","...","..."],"correct_index":0,"explanation":"..."} or {"type":"fill_blank","question":"Sentence with ___","answer":"word","explanation":"..."} or {"type":"short_answer","question":"...","answer":"model answer","explanation":"..."}. Generate exercises that test DEEP understanding (application, comparison, why) — not just recall. Only from the material.',
          prompt: `Generate ${per} exam question(s) from this explored topic: "${node.title || node.question}"\n\nMaterial:\n"""\n${material.slice(0, 2500)}\n"""`,
          temperature: 0.4,
          maxTokens: 600,
        })) as { exercises?: unknown[] };
        for (const e of (r.exercises ?? []).slice(0, per)) {
          const parsed = Exercise.safeParse(e);
          if (parsed.success) {
            questions.push({ id: crypto.randomUUID(), exercise: parsed.data, topic: (node.title || node.question).slice(0, 80) });
          }
        }
      } catch {
        // skip this topic on failure — exam continues with what generated
      }
      if (questions.length >= body.count) break;
    }
    if (!questions.length) return res.status(502).json({ error: "Could not generate exam questions" });
    res.json({ questions: questions.slice(0, body.count) });
  });

  // ---------- workspace agent (P1.7): plan, explicit confirmation, undo ----------
  app.post("/api/canvases/:id/agent/plan", async (req: Request, res: Response) => {
    const canvasId = req.params.id ?? "";
    if (!canvasRepo.get(canvasId)) return res.status(404).json({ error: "Canvas not found" });
    const parsed = z.object({ request: z.string().min(2).max(1000) }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Describe what you want the agent to do" });
    const nodes = nodeRepo
      .listByCanvas(canvasId)
      .filter((n) => n.status === "complete")
      .map((n) => ({ id: n.id, title: n.title || n.question }));
    if (nodes.length === 0) {
      return res.json({
        request: parsed.data.request,
        actions: [],
        note: "This workspace has no finished answers yet. Ask a question first, then the agent has something to work with.",
      });
    }
    try {
      const raw = await generateJsonLenient(router, "fast", {
        system: AGENT_SYSTEM,
        prompt: agentPrompt(parsed.data.request, nodes),
        temperature: 0.1,
        maxTokens: 400,
      });
      res.json(normalizeAgentActions(raw, nodes, parsed.data.request));
    } catch (err) {
      res.status(502).json({ error: `Could not plan that: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  app.post("/api/canvases/:id/agent/execute", (req: Request, res: Response) => {
    const canvasId = req.params.id ?? "";
    if (!canvasRepo.get(canvasId)) return res.status(404).json({ error: "Canvas not found" });
    const parsed = AgentExecuteRequest.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid agent plan", detail: parsed.error.flatten() });
    const now = Date.now();
    const results: AgentResult[] = [];
    const accepted: AgentAction[] = [];

    for (const action of parsed.data.actions) {
      const node = nodeRepo.get(action.node_id);
      if (!node || node.canvas_id !== canvasId) {
        results.push({ action_id: action.id, type: action.type, status: "failed", summary: "That answer is not in this workspace.", created_ids: [] });
        continue;
      }
      accepted.push({ ...action, node_title: node.title || node.question, title: action.title });
      if (action.type === "make_cards") {
        const id = crypto.randomUUID();
        cardRepo.insert({
          id,
          canvas_id: canvasId,
          node_id: node.id,
          concept: (node.title || node.question).slice(0, 80),
          explanation: (node.answer_text || node.question).slice(0, 400),
          example: "",
          source: node.title || node.question,
          notes: "",
          due_at: now + 86_400_000,
          times_reviewed: 0,
          last_reviewed_at: null,
          created_at: now,
        });
        results.push({ action_id: action.id, type: action.type, status: "done", summary: `Created a review card from "${node.title || node.question}".`, created_ids: [id] });
        continue;
      }
      const existing = libraryRepo.list(canvasId).find((i) => i.node_id === node.id);
      if (existing) {
        results.push({ action_id: action.id, type: action.type, status: "failed", summary: "That answer is already in the library.", created_ids: [] });
        continue;
      }
      const id = crypto.randomUUID();
      libraryRepo.insert({
        id,
        canvas_id: canvasId,
        node_id: node.id,
        title: node.title || node.question,
        question: node.question,
        answer_text: node.answer_text,
        visual_type: node.visual?.type ?? null,
        visual_spec: node.visual?.spec ?? null,
        tags: node.tags,
        saved_at: now,
      });
      results.push({ action_id: action.id, type: action.type, status: "done", summary: `Saved "${node.title || node.question}" to the library.`, created_ids: [id] });
    }

    if (accepted.length === 0) return res.status(400).json({ error: "No valid actions to run", results });
    const entry = agentRepo.append(canvasId, {
      id: crypto.randomUUID(),
      canvas_id: canvasId,
      request: parsed.data.request,
      actions: accepted,
      results,
      created_at: now,
      undone_at: null,
    });
    statsRepo.registerActivity();
    res.json({ entry });
  });

  app.get("/api/canvases/:id/agent/log", (req: Request, res: Response) => {
    const canvasId = req.params.id ?? "";
    if (!canvasRepo.get(canvasId)) return res.status(404).json({ error: "Canvas not found" });
    res.json({ entries: agentRepo.list(canvasId) });
  });

  app.post("/api/canvases/:id/agent/undo", (req: Request, res: Response) => {
    const canvasId = req.params.id ?? "";
    if (!canvasRepo.get(canvasId)) return res.status(404).json({ error: "Canvas not found" });
    const parsed = z.object({ entry_id: z.string().min(1) }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "entry_id is required" });
    const entry = agentRepo.list(canvasId).find((e) => e.id === parsed.data.entry_id);
    if (!entry) return res.status(404).json({ error: "That agent run is not in this workspace" });
    if (entry.undone_at) return res.status(400).json({ error: "That run is already undone" });

    const results: AgentResult[] = entry.results.map((result) => {
      if (result.status !== "done") return result;
      for (const id of result.created_ids) {
        if (result.type === "make_cards") {
          const card = cardRepo.get(id);
          if (card && card.canvas_id === canvasId) cardRepo.delete(id);
        } else {
          const item = libraryRepo.list(canvasId).find((i) => i.id === id);
          if (item) libraryRepo.delete(id);
        }
      }
      return { ...result, status: "undone", summary: `${result.summary} Undone.` };
    });
    const updated = agentRepo.update(canvasId, entry.id, (e) => ({ ...e, results, undone_at: Date.now() }));
    res.json({ entry: updated });
  });

  // ---------- exam grading (P1.6): free text is graded server-side, with a rubric ----------
  app.post("/api/exam/grade", async (req: Request, res: Response) => {
    const parsed = ExamGradeRequest.safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: "Invalid exam answer", detail: parsed.error.flatten() });
    const body = parsed.data;
    if (!canvasRepo.get(body.canvas_id)) return res.status(404).json({ error: "Canvas not found" });
    const ex = body.exercise;
    const rubric = ex.type === "short_answer" || ex.type === "scenario" ? ex.answer : "";

    if (ex.type === "multiple_choice") {
      const correct = body.response === ex.correct_index;
      return res.json({ correct, partial: false, score: correct ? 1 : 0, feedback: correct ? "Correct." : ex.explanation, concept: body.topic, rubric: "" });
    }
    if (ex.type === "fill_blank") {
      const correct = typeof body.response === "string" && body.response.trim().toLowerCase() === ex.answer.trim().toLowerCase();
      return res.json({ correct, partial: false, score: correct ? 1 : 0, feedback: correct ? "Correct." : ex.explanation, concept: body.topic, rubric: "" });
    }
    if (ex.type === "order_steps") {
      const correct =
        Array.isArray(body.response) && body.response.length === ex.steps.length && body.response.every((s: string, i: number) => s === ex.steps[i]);
      return res.json({ correct, partial: false, score: correct ? 1 : 0, feedback: correct ? "Correct." : ex.explanation, concept: body.topic, rubric: "" });
    }

    if (typeof body.response !== "string" || !body.response.trim()) {
      return res.status(400).json({ error: "Write an answer before asking for a grade" });
    }
    try {
      const g = (await generateJsonLenient(router, "fast", {
        system: GRADE_SYSTEM,
        prompt: gradePrompt(ex, body.response, body.topic),
        temperature: 0.1,
        maxTokens: 300,
      })) as { correct?: boolean; partial?: boolean; feedback?: string; concept?: string };
      const correct = g.correct === true;
      const partial = !correct && g.partial === true;
      res.json({
        correct,
        partial,
        score: correct ? 1 : partial ? 0.6 : 0,
        feedback: typeof g.feedback === "string" && g.feedback.trim() ? g.feedback.slice(0, 800) : correct ? "That matches the model answer." : "Compare your answer with the rubric and try again.",
        concept: (g.concept || body.topic).slice(0, 80),
        rubric,
      });
    } catch (err) {
      res.status(502).json({ error: `Grading failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  // ---------- mastery analytics (P1.6): derived from real attempts only ----------
  app.get("/api/canvases/:id/mastery-analytics", (req: Request, res: Response) => {
    const canvasId = req.params.id ?? "";
    if (!canvasRepo.get(canvasId)) return res.status(404).json({ error: "Canvas not found" });
    const mastery = conceptMasteryRepo.all(canvasId).map((m) => ({
      concept: m.concept,
      due_at: m.review_state.due_at,
      times_reviewed: m.review_state.times_reviewed,
    }));
    res.json(
      buildMasteryAnalytics(canvasId, examRepo.attemptRows(canvasId), mastery, Date.now(), {
        completion: analyticsRepo.completion(canvasId),
        media: analyticsRepo.media(canvasId),
      }),
    );
  });

  // ---------- graded exam history (P1.6): scores survive reloads ----------
  app.get("/api/canvases/:id/exam-results", (req: Request, res: Response) => {
    const canvasId = req.params.id ?? "";
    if (!canvasRepo.get(canvasId)) return res.status(404).json({ error: "Canvas not found" });
    res.json({ results: examRepo.listResults(canvasId) });
  });

  /**
   * Spaced-review integration (roadmap 6): pipe a completed exam's real answers into
   * the per-concept FSRS scheduler. A miss (or partial) pulls the topic's next review
   * forward; a correct answer pushes it out. Nothing is invented — only topics the
   * exam actually covered are scheduled.
   */
  app.post("/api/exam/submit", (req: Request, res: Response) => {
    const parsedSubmit = ExamSubmitRequest.safeParse(req.body ?? {});
    if (!parsedSubmit.success) {
      return res.status(400).json({ error: "Invalid exam submission", detail: parsedSubmit.error.flatten() });
    }
    const body = parsedSubmit.data;
    if (!canvasRepo.get(body.canvas_id)) return res.status(404).json({ error: "Canvas not found" });
    const now = Date.now();
    const gradeFor = (a: (typeof body.answers)[number]): "again" | "hard" | "good" =>
      a.correct ? "good" : a.partial ? "hard" : "again";
    const scheduled: { concept: string; correct: boolean; due_in_days: number }[] = [];
    for (const [i, a] of body.answers.entries()) {
      examRepo.insert({
        id: crypto.randomUUID(),
        canvas_id: body.canvas_id,
        topic: a.topic.slice(0, 80),
        concept: conceptKey(a.concept || a.topic),
        question: a.question.slice(0, 1000),
        response: "",
        correct: a.correct,
        partial: a.partial,
        score: a.score,
        feedback: a.feedback.slice(0, 800),
        created_at: now + i,
      });
      const key = conceptKey(a.topic);
      if (!key) continue;
      const existing = conceptMasteryRepo.get(body.canvas_id, key);
      const base = existing?.review_state ?? fsrs.initial();
      const next = fsrs.grade(base, gradeFor(a));
      conceptMasteryRepo.upsert({
        concept: key,
        canvas_id: body.canvas_id,
        review_state: next,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      });
      scheduled.push({ concept: a.topic, correct: a.correct, due_in_days: Math.max(0, Math.round((next.due_at - now) / 86400000)) });
    }
    statsRepo.registerActivity();
    res.json({ scheduled, due_now: conceptMasteryRepo.due(body.canvas_id, now).map((c) => c.concept) });
  });

  /** Due concepts for the review surface, inside one workspace (roadmap 6). */
  app.get("/api/review/concepts", (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const due = conceptMasteryRepo.due(canvasId, Date.now());
    res.json({ concepts: due.map((c) => ({ concept: c.concept, due_at: c.review_state.due_at, times_reviewed: c.review_state.times_reviewed })) });
  });

  // ---------- thinking map (thinking-spec §3) ----------
  app.post("/api/canvases/:id/map", async (req: Request, res: Response) => {
    const body = z.object({ topic: z.string().min(1).max(300).optional() }).parse(req.body ?? {});
    const canvas = canvasRepo.get(p(req, "id"));
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });

    const nodes = nodeRepo.listByCanvas(canvas.id).filter((n) => n.status === "complete");
    // Map needs something real to decompose: completed Q&As or an explicit topic.
    if (!nodes.length && !body.topic) {
      return res.status(400).json({ error: "Ask a question first, or provide a topic to map" });
    }
    const topic =
      body.topic ??
      (canvas.title + "\n" +
        nodes.map((n) => `Q: ${n.question}\nA: ${n.answer_text.slice(0, 300)}`).join("\n\n"));

    try {
      const raw = await generateJsonLenient(router, "quality", {
        system: MAP_SYSTEM,
        prompt: mapPrompt(topic.slice(0, 3000), nodes.map((n) => `- ${n.title || n.question}`).join("\n")),
        temperature: 0.4,
        maxTokens: 900,
      });
      const meta = raw as { title?: string; rationale?: string; branches?: { label?: string; question?: string }[] };
      const branches = (meta.branches ?? [])
        .filter((b) => b && typeof b.label === "string" && typeof b.question === "string")
        .slice(0, 7)
        .map((b) => ({
          id: crypto.randomUUID(),
          label: b.label!.slice(0, 60),
          question: b.question!.slice(0, 300),
          node_id: null as string | null,
        }));
      if (!branches.length) return res.status(502).json({ error: "Could not generate a thinking map" });

      const existing = mapRepo.forCanvas(canvas.id);
      if (existing) mapRepo.delete(existing.id);
      const map = {
        id: crypto.randomUUID(),
        canvas_id: canvas.id,
        topic: (body.topic ?? canvas.title).slice(0, 300),
        title: (meta.title ?? topic.split("\n")[0] ?? "Question map").slice(0, 80),
        rationale: (meta.rationale ?? "").slice(0, 400),
        branches,
        created_at: Date.now(),
      };
      mapRepo.create(map);
      res.status(201).json(map);
    } catch (err) {
      res.status(502).json({ error: `Map generation failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });

  /** All thinking maps (Explore surface, roadmap 7): what you've actually explored, never invented. */
  app.get("/api/maps", (_req: Request, res: Response) => {
    const rows = db.select().from(thinkingMaps).orderBy(desc(thinkingMaps.created_at)).all();
    const maps = rows.map((r) => {
      const canvas = canvasRepo.get(r.canvas_id);
      const branches = JSON.parse(r.branches) as MapBranch[];
      return {
        id: r.id,
        canvas_id: r.canvas_id,
        canvas_title: canvas?.title ?? "Imported canvas",
        topic: r.topic,
        title: r.title,
        rationale: r.rationale,
        branch_count: branches.length,
        created_at: r.created_at,
      };
    });
    res.json({ maps });
  });

  /** Start a map branch: creates a real node and runs the pipeline for it (thinking-spec §3). */
  app.post("/api/maps/:id/branches/:branchId/start", (req: Request, res: Response) => {
    const m = db.select().from(thinkingMaps).where(eq(thinkingMaps.id, p(req, "id"))).get();
    if (!m) return res.status(404).json({ error: "Map not found" });
    const branches = JSON.parse(m.branches) as { id: string; label: string; question: string; node_id: string | null }[];
    const branch = branches.find((b) => b.id === p(req, "branchId"));
    if (!branch) return res.status(404).json({ error: "Branch not found" });
    if (branch.node_id) {
      const existing = nodeRepo.get(branch.node_id);
      if (existing && existing.status !== "failed") return res.json(existing);
      if (existing) nodeRepo.delete(existing.id);
    }

    const canvas = canvasRepo.get(m.canvas_id);
    if (!canvas) return res.status(404).json({ error: "Canvas not found" });
    const question = branch.question;
    const now = Date.now();
    const node: NodeEntity = {
      id: crypto.randomUUID(),
      canvas_id: canvas.id,
      parent_id: null,
      branch_origin: "thread",
      status: "answering",
      title: "",
      question,
      answer_text: "",
      key_terms: [],
      suggested_followups: [],
      tags: [],
      visual: null,
      position: { x: 0, y: 0 },
      width: 420,
      collapsed: false,
      saved_to_library: false,
      model_used: "",
      web_search_used: false,
      context_summary: "",
      mode: "",
      sources: [],
      provenance: null,
      gaps: [],
      material_id: null,
      sections: [],
      note: "",
      important: false,
      review_state: fsrs.initial(),
      created_at: now,
      updated_at: now,
    };
    nodeRepo.insert(node);
    mapRepo.attachBranch(m.id, branch.id, node.id);
    canvasRepo.touch(canvas.id);
    statsRepo.registerActivity();
    statsRepo.addStars(1);
    res.status(201).json(node);
    void runPipeline(
      node,
      [],
      {
        request: {
          canvas_id: canvas.id,
          parent_id: null,
          branch_origin: "thread",
          question,
          position: node.position,
          model_speed: "fast",
          web_search: false,
        },
        abort: new AbortController().signal,
        profile: profileOf(canvas.id),
      },
      { router, nodes: nodeRepo },
      () => {},
    );
  });

  /**
   * Conceptual connections INSIDE one workspace (thinking-spec §6) — real bridges
   * only, from this canvas's own answers. Never infers across workspaces.
   */
  const connectionsCache = new Map<string, { at: number; data: unknown }>();
  app.get("/api/connections", async (req: Request, res: Response) => {
    const canvasId = scopedCanvas(req, res);
    if (!canvasId) return;
    const cached = connectionsCache.get(canvasId);
    // This endpoint runs a live LLM call; cache briefly so the home page stays instant.
    if (cached && Date.now() - cached.at < 120_000) {
      return res.json(cached.data);
    }
    const completed = db
      .select({ id: nodes.id, canvas_id: nodes.canvas_id, title: nodes.title, question: nodes.question, answer_text: nodes.answer_text, created_at: nodes.created_at })
      .from(nodes)
      .where(and(eq(nodes.canvas_id, canvasId), eq(nodes.status, "complete")))
      .orderBy(desc(nodes.created_at))
      .limit(40)
      .all();
    if (completed.length < 2) return res.json({ connections: [] });

    // Use the most recent complete node as the current thread of curiosity.
    const current = completed[0]!;
    const others = completed.slice(1).filter((n) => n.id !== current.id);
    if (!others.length) return res.json({ connections: [] });

    try {
      const raw = await generateJsonLenient(router, "fast", {
        system: CONNECTIONS_SYSTEM,
        prompt: connectionsPrompt(
          `${current.question}\n${current.answer_text.slice(0, 600)}`,
          others.map((n) => `- ${n.title || n.question}: ${n.answer_text.slice(0, 150)}`).join("\n"),
        ),
        temperature: 0.3,
        maxTokens: 400,
      });
      const conns = raw as { connections?: { a_title?: string; b_title?: string; why?: string; question?: string }[] };
      const trimSentence = (s: string, max: number) => {
        const clipped = s.slice(0, max);
        const lastDot = Math.max(clipped.lastIndexOf(". "), clipped.lastIndexOf("! "), clipped.lastIndexOf("? "));
        return (lastDot > 40 ? clipped.slice(0, lastDot + 1) : clipped).trim();
      };
      const list = (conns.connections ?? [])
        .filter((c) => c && typeof c.why === "string" && typeof c.question === "string")
        .slice(0, 2)
        .map((c) => ({
          from_node: current.id,
          a_title: (c.a_title ?? (current.title || current.question)).slice(0, 80),
          b_title: (c.b_title ?? "").slice(0, 80),
          why: trimSentence(c.why!, 220),
          question: c.question!.slice(0, 200),
        }));
      const payload = { connections: list };
      connectionsCache.set(canvasId, { at: Date.now(), data: payload });
      res.json(payload);
    } catch {
      const payload = { connections: [] };
      connectionsCache.set(canvasId, { at: Date.now(), data: payload });
      res.json(payload); // no connection surfaced when generation fails — never fabricated client-side
    }
  });

  // Central error handler: zod → 400, anything else → 500
  app.use((err: unknown, _req: Request, res: Response, _next: unknown) => {
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: "Validation failed", detail: err.flatten() });
    } else {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // The worker is off in unit tests so a test can drive the queue deterministically.
  if (process.env.NODE_ENV !== "test" || process.env.CANVAS_JOB_WORKER === "on") jobs.start();

  return {
    app,
    repos: {
      canvasRepo,
      nodeRepo,
      libraryRepo,
      statsRepo,
      conceptMasteryRepo,
      mapRepo,
      linkRepo,
      cardRepo,
      materialRepo,
      practiceRepo,
      jobRepo,
      mediaRepo,
      chunkRepo,
      courseRepo,
      remedialRepo,
      checkpointRepo,
    },
    /** Raw handle for tests and maintenance scripts. */
    dbForTests: db,
    router,
    jobs,
    media: mediaStore,
    close: () => {
      jobs.stop();
      ctx.close();
    },
  };
}
