import type {
  AskEvent,
  GraphResponse,
  CanvasEntity,
  NodeEntity,
  AppStats,
  LibraryItem,
  LearningPath,
  Exercise,
  PracticeAttempt,
  KnowledgeCard,
  SourceMaterial,
  MaterialSummary,
  LearningStats,
  LearningProfile,
  ThinkingMap,
  KnowledgeGraph,
  ExamQuestion,
  CanvasSources,
  Artifact,
  ArtifactKind,
  OpenRouterSettings,
  UpdateOpenRouterPreferences,
  BoardEntry,
  VideoChapter,
  Course,
  CourseSummary,
  CoursePlan,
  Lesson,
  RetrievalResult,
  MaterialIndexState,
  CheckpointAttempt,
  CheckpointSource,
  GradeCheckpointResponse,
  CitationReport,
  LessonRationale,
  RemediationPlan,
  CourseAccess,
  RemedialLesson,
  ConceptGraph,
  RecallSession,
  ExamGradeResponse,
  MasteryAnalytics,
  ExamHistoryRow,
  AgentPlan,
  AgentLogEntry,
  AgentAction,
  ContentLanguage,
  BridgeConfigView,
  BridgeLogEntry,
} from "@canvas-learn/shared";

/** Generated learning media for one workspace. */
export interface MediaAssetView {
  id: string;
  canvas_id: string;
  kind: string;
  title: string;
  mime: string;
  bytes: number;
  duration_ms: number | null;
  created_at: number;
  meta: {
    chapters?: VideoChapter[];
    source_node_id?: string;
    source_question?: string;
    caption_path?: string;
    [key: string]: unknown;
  };
}

export interface JobView {
  id: string;
  canvas_id: string;
  kind: string;
  target_id: string | null;
  state: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  progress: number;
  stage: string;
  error: string | null;
  attempts: number;
  created_at: number;
  result: unknown;
}

/** Cross-canvas conceptual bridge (thinking-spec §6), served from real exploration history. */
export interface ConnectionIdea {
  from_node: string;
  a_title: string;
  b_title: string;
  why: string;
  question: string;
}

/** Effective model configuration for one role (mirrors server modelConfig.ts). */
export interface ModelRoleConfig {
  effective: string;
  source: "env" | "saved" | "default";
  saved: string | null;
  env: string | null;
  fallback: string;
  savedIgnored: boolean;
  savedIgnoreReason: "env_override" | "not_installed" | null;
}

export interface SettingsModels {
  fast: ModelRoleConfig;
  quality: ModelRoleConfig;
  installed: string[];
  ollamaReachable: boolean;
}

export interface Health {
  ok: boolean;
  ollama_reachable: boolean;
  local_models: string[];
  fast_model: string;
  quality_model: string;
  openrouter_keyed: boolean;
  openrouter_quota_limited: boolean;
  prefer_openrouter: boolean;
  openrouter_free_models: string[];
}

const BASE = "/api";

export class ApiError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
    this.name = "ApiError";
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    const error = body as { error?: string; code?: string };
    throw new ApiError(error.error ?? `HTTP ${res.status}`, res.status, error.code);
  }
  return res.json() as Promise<T>;
}

/** One search hit: a node matched by question / answer / terms, with its source canvas. */
export interface SearchHit {
  node_id: string;
  canvas_id: string;
  canvas_title: string;
  title: string;
  question: string;
  field: "question" | "answer" | "term" | "title";
  snippet: string;
  score: number;
}

/** A local backup snapshot of app.db (with the metadata gathered at backup time). */
export interface BackupInfo {
  name: string;
  created_at: number;
  size_bytes: number;
  canvases: number;
  nodes: number;
  integrity: "ok" | "unchecked";
}

export const api = {
  health: () => fetch(`${BASE}/health`).then((r) => json<Health>(r)),

  settingsOpenRouter: () => fetch(`${BASE}/settings/openrouter`).then((r) => json<OpenRouterSettings>(r)),
  saveSettingsOpenRouter: (body: UpdateOpenRouterPreferences) =>
    fetch(`${BASE}/settings/openrouter`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => json<OpenRouterSettings>(r)),
  testOpenRouter: () =>
    fetch(`${BASE}/settings/openrouter/test`, { method: "POST" }).then((r) => json<{ ok: boolean; message: string }>(r)),

  settingsModels: () => fetch(`${BASE}/settings/models`).then((r) => json<SettingsModels>(r)),
  refreshSettingsModels: () => fetch(`${BASE}/settings/models?refresh=1`).then((r) => json<SettingsModels>(r)),
  saveSettingsModels: (body: { fast?: string | null; quality?: string | null }) =>
    fetch(`${BASE}/settings/models`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) => json<SettingsModels>(r)),

  search: (q: string, limit = 20) =>
    fetch(`${BASE}/search?q=${encodeURIComponent(q)}&limit=${limit}`).then((r) =>
      r.ok ? json<{ results: SearchHit[] }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  listBackups: () => fetch(`${BASE}/backups`).then((r) => json<{ backups: BackupInfo[]; database_path: string; backups_path: string }>(r)),
  createBackup: (label?: string) =>
    fetch(`${BASE}/backups`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: label ?? null }),
    }).then((r) => (r.ok ? json<BackupInfo>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))))),
  restoreBackup: (name: string) =>
    fetch(`${BASE}/backups/${encodeURIComponent(name)}/restore`, { method: "POST" }).then((r) =>
      r.ok
        ? json<{ restored: string; safety_backup: string; canvases: number; nodes: number }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  listCanvases: () => fetch(`${BASE}/canvases`).then((r) => json<CanvasEntity[]>(r)),
  createCanvas: (title?: string) =>
    fetch(`${BASE}/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }).then((r) => json<CanvasEntity>(r)),
  renameCanvas: (id: string, title: string) =>
    fetch(`${BASE}/canvases/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }).then((r) => json<CanvasEntity>(r)),
  deleteCanvas: (id: string) => fetch(`${BASE}/canvases/${id}`, { method: "DELETE" }).then(async (res) => {
    if (!res.ok) await json<never>(res);
  }),

  graph: (canvasId: string) => fetch(`${BASE}/canvases/${canvasId}/graph`).then((r) => json<GraphResponse>(r)),

  patchNode: (
    id: string,
    patch: Partial<Pick<NodeEntity, "position" | "width" | "collapsed" | "saved_to_library" | "title" | "note" | "important">>,
  ) =>
    fetch(`${BASE}/nodes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    }).then((r) => json<NodeEntity>(r)),
  deleteNode: (id: string) =>
    fetch(`${BASE}/nodes/${id}`, { method: "DELETE" }).then((r) => json<{ deleted: string[] }>(r)),

  stats: () => fetch(`${BASE}/stats`).then((r) => json<AppStats>(r)),

  dueNodes: (canvasId: string) =>
    fetch(`${BASE}/review/due?canvas_id=${encodeURIComponent(canvasId)}`).then((r) => json<NodeEntity[]>(r)),
  gradeReview: (nodeId: string, grade: "again" | "hard" | "good" | "easy") =>
    fetch(`${BASE}/review/${nodeId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grade }),
    }).then((r) => r.json()),

  library: (canvasId: string) =>
    fetch(`${BASE}/library?canvas_id=${encodeURIComponent(canvasId)}`).then((r) => json<LibraryItem[]>(r)),

  summarizeCanvas: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/summarize`, { method: "POST" }).then((r) => json<NodeEntity>(r)),

  // ---------- learning layer (spec §2-§12, §19) ----------

  // ---------- generated media (per workspace) ----------
  media: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/media`).then((r) => json<MediaAssetView[]>(r)),
  mediaUrl: (id: string, canvasId: string) =>
    `${BASE}/media/${id}?canvas_id=${encodeURIComponent(canvasId)}`,
  mediaDownloadUrl: (id: string, canvasId: string) =>
    `${BASE}/media/${id}?canvas_id=${encodeURIComponent(canvasId)}&download=1`,
  captionsUrl: (id: string, canvasId: string) =>
    `${BASE}/media/${id}/captions?canvas_id=${encodeURIComponent(canvasId)}`,
  deleteMedia: (id: string, canvasId: string) =>
    fetch(`${BASE}/media/${id}?canvas_id=${encodeURIComponent(canvasId)}`, { method: "DELETE" }),
  createVideo: (canvasId: string, source: { node_id?: string; lesson_id?: string; focus?: string }) =>
    fetch(`${BASE}/canvases/${canvasId}/videos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...source, focus: source.focus?.trim() || undefined }),
    }).then((r) =>
      r.ok ? json<{ job: JobView; deduped?: boolean }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  createPodcast: (canvasId: string, source: { node_id?: string; lesson_id?: string; focus?: string }) =>
    fetch(`${BASE}/canvases/${canvasId}/podcasts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...source, focus: source.focus?.trim() || undefined }),
    }).then((r) =>
      r.ok ? json<{ job: JobView; deduped?: boolean }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  gradeCheckpoint: (body: { canvas_id: string; source_kind: CheckpointSource; source_id: string; ord: number; answer: string }) =>
    fetch(`${BASE}/checkpoints/grade`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) =>
      r.ok ? json<GradeCheckpointResponse>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  checkpointAttempts: (canvasId: string, kind: CheckpointSource, sourceId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/checkpoints?source_kind=${kind}&source_id=${encodeURIComponent(sourceId)}`).then((r) =>
      json<{ attempts: CheckpointAttempt[] }>(r),
    ),

  // ---- courses & lessons (P0.3/P0.4) ----
  draftCoursePlan: (canvasId: string, body: { topic?: string; source_id?: string }, signal?: AbortSignal) =>
    fetch(`${BASE}/canvases/${canvasId}/courses/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }).then((r) =>
      r.ok ? json<{ plan: CoursePlan; grounding_chars: number }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  createCourse: (canvasId: string, plan: CoursePlan, sourceId?: string | null) =>
    fetch(`${BASE}/canvases/${canvasId}/courses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan, source_id: sourceId ?? null }),
    }).then((r) =>
      r.ok ? json<{ course: Course }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  courses: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/courses`).then((r) => json<{ courses: CourseSummary[] }>(r)),
  course: (id: string, canvasId: string) =>
    fetch(`${BASE}/courses/${id}?canvas_id=${encodeURIComponent(canvasId)}`).then((r) =>
      r.ok ? json<{ course: Course }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  bridgeStatus: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/bridge`).then((r) => json<BridgeConfigView>(r)),
  enableBridge: (canvasId: string, scopes: string[]) =>
    fetch(`${BASE}/canvases/${canvasId}/bridge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scopes }),
    }).then((r) =>
      r.ok
        ? json<{ token: string; config: BridgeConfigView }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  disableBridge: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/bridge`, { method: "DELETE" }).then((r) => json<BridgeConfigView>(r)),
  bridgeLog: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/bridge/log`).then((r) => json<{ entries: BridgeLogEntry[] }>(r)),
  language: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/language`).then((r) => json<{ language: ContentLanguage }>(r)),
  setLanguage: (canvasId: string, language: string) =>
    fetch(`${BASE}/canvases/${canvasId}/language`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language }),
    }).then((r) =>
      r.ok ? json<{ language: ContentLanguage }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  coursePackageUrl: (id: string, canvasId: string) =>
    `${BASE}/courses/${id}/package?canvas_id=${encodeURIComponent(canvasId)}`,
  importCoursePackage: (canvasId: string, filename: string, contentBase64: string) =>
    fetch(`${BASE}/course-packages/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canvas_id: canvasId, filename, content_base64: contentBase64 }),
    }).then((r) =>
      r.ok
        ? json<{ imported: true; course_id: string; title: string; lessons: number; sources: number; media: number }>(r)
        : json<{ error: string; reason?: string }>(r).then((b) => Promise.reject(new Error(b.reason ?? b.error))),
    ),
  courseCitations: (id: string, canvasId: string) =>
    fetch(`${BASE}/courses/${id}/citations?canvas_id=${encodeURIComponent(canvasId)}`).then((r) =>
      r.ok ? json<CitationReport>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  backfillCitations: (canvasId: string, body: { course_id?: string; force?: boolean }) =>
    fetch(`${BASE}/canvases/${canvasId}/citations/backfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) =>
      r.ok ? json<{ job: JobView; deduped?: boolean }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  updateCoursePlan: (id: string, canvasId: string, plan: CoursePlan) =>
    fetch(`${BASE}/courses/${id}?canvas_id=${encodeURIComponent(canvasId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan }),
    }).then((r) =>
      r.ok ? json<{ course: Course }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  generateCourse: (id: string, canvasId: string) =>
    fetch(`${BASE}/courses/${id}/generate?canvas_id=${encodeURIComponent(canvasId)}`, { method: "POST" }).then((r) =>
      r.ok ? json<{ job: JobView; deduped?: boolean }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  deleteCourse: (id: string, canvasId: string) =>
    fetch(`${BASE}/courses/${id}?canvas_id=${encodeURIComponent(canvasId)}`, { method: "DELETE" }),
  lesson: (id: string, canvasId: string) =>
    fetch(`${BASE}/lessons/${id}?canvas_id=${encodeURIComponent(canvasId)}`).then((r) =>
      r.ok ? json<{ lesson: Lesson }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  generateLesson: (id: string, canvasId: string) =>
    fetch(`${BASE}/lessons/${id}/generate?canvas_id=${encodeURIComponent(canvasId)}`, { method: "POST" }).then((r) =>
      r.ok ? json<{ job: JobView; deduped?: boolean }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  completeLesson: (id: string, canvasId: string, readOnly = false) =>
    fetch(`${BASE}/lessons/${id}/complete?canvas_id=${encodeURIComponent(canvasId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ read_only: readOnly }),
    }).then((r) =>
      r.ok
        ? json<{ lesson: Lesson; completion: { total: number; done: number } }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  jobs: (canvasId: string) =>
    fetch(`${BASE}/jobs?canvas_id=${encodeURIComponent(canvasId)}`).then((r) => json<JobView[]>(r)),
  job: (id: string, canvasId: string) =>
    fetch(`${BASE}/jobs/${id}?canvas_id=${encodeURIComponent(canvasId)}`).then((r) => json<JobView>(r)),
  cancelJob: (id: string, canvasId: string) =>
    fetch(`${BASE}/jobs/${id}/cancel?canvas_id=${encodeURIComponent(canvasId)}`, { method: "POST" }).then((r) => json<JobView>(r)),
  retryJob: (id: string, canvasId: string) =>
    fetch(`${BASE}/jobs/${id}/retry?canvas_id=${encodeURIComponent(canvasId)}`, { method: "POST" }).then((r) =>
      r.ok ? json<JobView>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  board: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/board`).then((r) => json<{ entries: BoardEntry[] }>(r)),
  saveBoard: (canvasId: string, entries: BoardEntry[]) =>
    fetch(`${BASE}/canvases/${canvasId}/board`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entries }),
    }).then((r) =>
      r.ok ? json<{ entries: BoardEntry[] }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  getProfile: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/profile`).then((r) => json<{ profile: LearningProfile }>(r)),
  setProfile: (canvasId: string, profile: LearningProfile) =>
    fetch(`${BASE}/canvases/${canvasId}/profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(profile),
    }).then((r) => json<{ profile: LearningProfile }>(r)),

  buildPath: (canvasId: string, opts?: { topic?: string; source_id?: string; profile?: LearningProfile }) =>
    fetch(`${BASE}/canvases/${canvasId}/path`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts ?? {}),
    }).then((r) => json<LearningPath>(r)),
  startPathSection: (pathId: string, sectionId: string) =>
    fetch(`${BASE}/paths/${pathId}/sections/${sectionId}/start`, { method: "POST" }).then((r) =>
      r.ok ? json<NodeEntity>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  // ---- thinking layer (thinking-spec) ----
  buildMap: (canvasId: string, topic?: string) =>
    fetch(`${BASE}/canvases/${canvasId}/map`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(topic ? { topic } : {}),
    }).then((r) => (r.ok ? json<ThinkingMap>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))))),
  startMapBranch: (mapId: string, branchId: string) =>
    fetch(`${BASE}/maps/${mapId}/branches/${branchId}/start`, { method: "POST" }).then((r) =>
      r.ok ? json<NodeEntity>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  connections: (canvasId: string) =>
    fetch(`${BASE}/connections?canvas_id=${encodeURIComponent(canvasId)}`).then((r) => json<{ connections: ConnectionIdea[] }>(r)),
  knowledgeGraph: (canvasId: string) =>
    fetch(`${BASE}/knowledge-graph?canvas_id=${encodeURIComponent(canvasId)}`).then((r) => json<KnowledgeGraph>(r)),
  conceptGraph: (canvasId: string, scope?: { courseId?: string | null; moduleId?: string | null }) => {
    const params = new URLSearchParams();
    if (scope?.courseId) params.set("course_id", scope.courseId);
    if (scope?.moduleId) params.set("module_id", scope.moduleId);
    const qs = params.toString();
    return fetch(`${BASE}/canvases/${encodeURIComponent(canvasId)}/concept-graph${qs ? `?${qs}` : ""}`).then((r) => json<ConceptGraph>(r));
  },
  generateExam: (count: number, canvasId: string) =>
    fetch(`${BASE}/exam/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ count, canvas_id: canvasId }),
    }).then((r) =>
      r.ok ? json<{ questions: ExamQuestion[] }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  /** Spaced-review integration (roadmap 6): pipe a completed exam's real answers into per-concept FSRS. */
  gradeExam: (body: {
    canvas_id: string;
    topic: string;
    exercise: Exercise;
    response: string | string[] | number | null;
  }) =>
    fetch(`${BASE}/exam/grade`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) =>
      r.ok
        ? json<ExamGradeResponse>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  masteryAnalytics: (canvasId: string) =>
    fetch(`${BASE}/canvases/${encodeURIComponent(canvasId)}/mastery-analytics`).then((r) =>
      r.ok ? json<MasteryAnalytics>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  examResults: (canvasId: string) =>
    fetch(`${BASE}/canvases/${encodeURIComponent(canvasId)}/exam-results`).then((r) => json<{ results: ExamHistoryRow[] }>(r)),
  submitExam: (body: {
    canvas_id: string;
    answers: {
      topic: string;
      correct: boolean;
      partial?: boolean;
      score?: number;
      feedback?: string;
      concept?: string;
      question?: string;
    }[];
  }) =>
    fetch(`${BASE}/exam/submit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) =>
      r.ok
        ? json<{ scheduled: { concept: string; correct: boolean; due_in_days: number }[]; due_now: string[] }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  /** Concepts whose review is due - weak topics resurface here (roadmap 6). */
  reviewConcepts: (canvasId: string) =>
    fetch(`${BASE}/review/concepts?canvas_id=${encodeURIComponent(canvasId)}`).then((r) =>
      json<{ concepts: { concept: string; due_at: number; times_reviewed: number }[] }>(r),
    ),
  weakConcepts: (canvasId: string) =>
    fetch(`${BASE}/practice/weak?canvas_id=${encodeURIComponent(canvasId)}`).then((r) =>
      json<{ concept: string; misses: number }[]>(r),
    ),

  /** All thinking maps across canvases - the Explore surface (roadmap 7). */
  maps: () =>
    fetch(`${BASE}/maps`).then((r) =>
      json<{
        maps: {
          id: string;
          canvas_id: string;
          canvas_title: string;
          topic: string;
          title: string;
          rationale: string;
          branch_count: number;
          created_at: number;
        }[];
      }>(r),
    ),

  planAgent: (canvasId: string, request: string) =>
    fetch(`${BASE}/canvases/${encodeURIComponent(canvasId)}/agent/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request }),
    }).then((r) =>
      r.ok ? json<AgentPlan>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  executeAgent: (canvasId: string, request: string, actions: AgentAction[]) =>
    fetch(`${BASE}/canvases/${encodeURIComponent(canvasId)}/agent/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ request, actions }),
    }).then((r) =>
      r.ok
        ? json<{ entry: AgentLogEntry }>(r)
        : json<{ error: string; results?: unknown }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  agentLog: (canvasId: string) =>
    fetch(`${BASE}/canvases/${encodeURIComponent(canvasId)}/agent/log`).then((r) => json<{ entries: AgentLogEntry[] }>(r)),
  undoAgent: (canvasId: string, entryId: string) =>
    fetch(`${BASE}/canvases/${encodeURIComponent(canvasId)}/agent/undo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ entry_id: entryId }),
    }).then((r) =>
      r.ok ? json<{ entry: AgentLogEntry }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  recallSession: (canvasId: string) =>
    fetch(`${BASE}/canvases/${encodeURIComponent(canvasId)}/recall-session`, { method: "POST" }).then((r) =>
      r.ok ? json<RecallSession>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  submitRecall: (nodeId: string, explanation: string) =>
    fetch(`${BASE}/recall`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: nodeId, explanation }),
    }).then((r) =>
      r.ok
        ? json<{ understanding: "strong" | "partial" | "weak"; missing: string[]; misconception: string; feedback: string; mastery_updated?: number }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  generatePractice: (nodeId: string, count = 3) =>
    fetch(`${BASE}/practice/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: nodeId, count }),
    }).then((r) =>
      r.ok ? json<{ exercises: Exercise[] }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  submitPractice: (body: { exercise: Exercise; response: unknown; node_id?: string | null; canvas_id?: string | null }) =>
    fetch(`${BASE}/practice/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) =>
      r.ok ? json<PracticeAttempt>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  reinforce: (concept: string) =>
    fetch(`${BASE}/practice/reinforce`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ concept }),
    }).then((r) =>
      r.ok
        ? json<{ explanation: string; exercise: Exercise | null }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  createCard: (nodeId: string) =>
    fetch(`${BASE}/cards`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ node_id: nodeId }),
    }).then((r) =>
      r.ok ? json<KnowledgeCard>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  cards: (canvasId: string) =>
    fetch(`${BASE}/cards?canvas_id=${encodeURIComponent(canvasId)}`).then((r) => json<KnowledgeCard[]>(r)),
  dueCards: (canvasId: string) =>
    fetch(`${BASE}/cards/due?canvas_id=${encodeURIComponent(canvasId)}`).then((r) => json<KnowledgeCard[]>(r)),
  updateCardNotes: (id: string, notes: string) =>
    fetch(`${BASE}/cards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes }),
    }).then((r) => json<KnowledgeCard>(r)),
  reviewCard: (id: string, correct: boolean) =>
    fetch(`${BASE}/cards/${id}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ correct }),
    }).then((r) => json<KnowledgeCard>(r)),
  deleteCard: (id: string) => fetch(`${BASE}/cards/${id}`, { method: "DELETE" }),

  createMaterial: (body: { kind: "text" | "url"; title?: string; content?: string; url?: string; canvas_id: string }) =>
    fetch(`${BASE}/materials`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).then((r) =>
      r.ok ? json<SourceMaterial>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  /** File upload (.txt/.md/.html/.pdf) - read the file as base64 first. */
  uploadMaterial: (filename: string, contentBase64: string, canvasId: string) =>
    fetch(`${BASE}/materials/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename, content_base64: contentBase64, canvas_id: canvasId ?? null }),
    }).then((r) =>
      r.ok ? json<SourceMaterial>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  /** A recording is transcribed locally, then appears as a normal source. */
  transcribeMaterial: (filename: string, contentBase64: string, canvasId: string) =>
    fetch(`${BASE}/materials/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename, content_base64: contentBase64, canvas_id: canvasId }),
    }).then((r) =>
      r.ok
        ? json<{ job: JobView; status: string }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  /** Source Explorer data: canvas materials + per-answer provenance audit. */
  canvasSources: (canvasId: string) => fetch(`${BASE}/canvases/${canvasId}/sources`).then((r) => json<CanvasSources>(r)),
  materials: (canvasId: string) =>
    fetch(`${BASE}/materials?canvas_id=${encodeURIComponent(canvasId)}`).then((r) =>
      json<Omit<SourceMaterial, "content">[]>(r),
    ),
  material: (id: string, canvasId: string) =>
    fetch(`${BASE}/materials/${id}?canvas_id=${encodeURIComponent(canvasId)}`).then((r) =>
      r.ok ? json<SourceMaterial>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  materialAudioUrl: (id: string, canvasId: string) =>
    `${BASE}/materials/${encodeURIComponent(id)}/audio?canvas_id=${encodeURIComponent(canvasId)}`,
  materialExcerpt: (id: string, canvasId: string, start: number, end: number) =>
    fetch(
      `${BASE}/materials/${id}/excerpt?canvas_id=${encodeURIComponent(canvasId)}&start=${start}&end=${end}`,
    ).then((r) =>
      r.ok
        ? json<{
            material_id: string;
            title: string;
            kind: SourceMaterial["kind"];
            content_chars: number;
            page: number | null;
            at_ms: number | null;
            start_char: number;
            end_char: number;
            window_start: number;
            window_end: number;
            text: string;
          }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  createRemedial: (canvasId: string, lessonId: string, concept: string) =>
    fetch(`${BASE}/canvases/${canvasId}/remedials`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lesson_id: lessonId, concept }),
    }).then((r) =>
      r.ok
        ? json<{ remedial?: RemedialLesson; job?: JobView; cached?: boolean; deduped?: boolean }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  remedial: (canvasId: string, lessonId: string, concept: string) =>
    fetch(
      `${BASE}/canvases/${canvasId}/remedials?lesson_id=${encodeURIComponent(lessonId)}&concept=${encodeURIComponent(concept)}`,
    ).then((r) =>
      r.status === 404
        ? null
        : r.ok
          ? json<{ remedial: RemedialLesson }>(r).then((b) => b.remedial)
          : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  courseAccess: (courseId: string, canvasId: string) =>
    fetch(`${BASE}/courses/${courseId}/access?canvas_id=${encodeURIComponent(canvasId)}`).then((r) =>
      r.ok ? json<CourseAccess>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  unlockLesson: (lessonId: string, canvasId: string) =>
    fetch(`${BASE}/lessons/${lessonId}/unlock?canvas_id=${encodeURIComponent(canvasId)}`, { method: "POST" }).then((r) =>
      r.ok ? json<{ lesson_id: string; unlocked: boolean }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  remediation: (lessonId: string, canvasId: string, concept: string) =>
    fetch(
      `${BASE}/lessons/${lessonId}/remediation?canvas_id=${encodeURIComponent(canvasId)}&concept=${encodeURIComponent(concept)}`,
    ).then((r) =>
      r.ok ? json<RemediationPlan>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  lessonRationale: (lessonId: string, canvasId: string) =>
    fetch(`${BASE}/lessons/${lessonId}/rationale?canvas_id=${encodeURIComponent(canvasId)}`).then((r) =>
      r.ok
        ? json<LessonRationale>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  deleteMaterial: (id: string, canvasId: string) =>
    fetch(`${BASE}/materials/${id}?canvas_id=${encodeURIComponent(canvasId)}`, { method: "DELETE" }),
  materialSummary: (id: string, canvasId: string) =>
    fetch(`${BASE}/materials/${id}/summary?canvas_id=${encodeURIComponent(canvasId)}`, { method: "POST" }).then((r) =>
      r.ok ? json<MaterialSummary>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  indexMaterial: (id: string, canvasId: string) =>
    fetch(`${BASE}/materials/${id}/index?canvas_id=${encodeURIComponent(canvasId)}`, { method: "POST" }).then((r) =>
      r.ok ? json<{ job: JobView; material_id: string }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  retrieve: (canvasId: string, query: string, opts?: { k?: number; materialId?: string; mode?: "auto" | "lexical" }) =>
    fetch(
      `${BASE}/canvases/${canvasId}/retrieve?q=${encodeURIComponent(query)}` +
        (opts?.k ? `&k=${opts.k}` : "") +
        (opts?.materialId ? `&material_id=${encodeURIComponent(opts.materialId)}` : "") +
        (opts?.mode && opts.mode !== "auto" ? `&mode=${opts.mode}` : ""),
    ).then((r) =>
      r.ok ? json<RetrievalResult>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  createLink: (canvasId: string, source: string, target: string, label?: string) =>
    fetch(`${BASE}/canvases/${canvasId}/links`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source, target, label }),
    }).then((r) => json<{ id: string; source: string; target: string; label: string }>(r)),
  deleteLink: (id: string) => fetch(`${BASE}/links/${id}`, { method: "DELETE" }),

  generateVisual: (body: { node_id?: string; question?: string; text: string; kind?: "diagram" | "picture"; compare?: boolean }, signal?: AbortSignal) =>
    fetch(`${BASE}/visual`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    }).then((r) => json<{ visual: NodeEntity["visual"] }>(r)),

  // ---------- artifacts (generated from this canvas's real Q&A) ----------
  canvasArtifacts: (canvasId: string) => fetch(`${BASE}/canvases/${canvasId}/artifacts`).then((r) => json<Artifact[]>(r)),
  createArtifact: (canvasId: string, kind: ArtifactKind) =>
    fetch(`${BASE}/canvases/${canvasId}/artifacts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind }),
    }).then((r) =>
      r.ok ? json<Artifact>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),
  deleteArtifact: (id: string) => fetch(`${BASE}/artifacts/${id}`, { method: "DELETE" }),
  importArtifactCards: (id: string) =>
    fetch(`${BASE}/artifacts/${id}/import-cards`, { method: "POST" }).then((r) =>
      r.ok ? json<{ added: number; total: number }>(r) : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  /** Audio recap (roadmap 5): a short spoken summary of this canvas's real Q&A. */
  recap: (canvasId: string) =>
    fetch(`${BASE}/canvases/${canvasId}/recap`, { method: "POST" }).then((r) =>
      r.ok
        ? json<{ text: string; model_used: string; node_count: number }>(r)
        : json<{ error: string }>(r).then((b) => Promise.reject(new Error(b.error))),
    ),

  learningStats: (canvasId?: string) =>
    fetch(`${BASE}/learning-stats${canvasId ? `?canvas_id=${encodeURIComponent(canvasId)}` : ""}`).then((r) =>
      json<LearningStats>(r),
    ),

  importData: (payload: unknown) =>
    fetch(`${BASE}/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then((r) =>
      json<{
        canvases_imported: number;
        nodes_imported: number;
        maps_imported: number;
        links_imported: number;
        cards_imported: number;
        materials_imported: number;
      }>(r),
    ),

  exportUrl: `${BASE}/export`,
};

export interface AskStreamHandlers {
  onEvent: (e: AskEvent) => void;
  onError?: (err: Error) => void;
}

/**
 * POST /api/nodes/ask and consume the SSE stream (fetch ReadableStream - no EventSource,
 * because we need POST). Buffers partial `data:` lines like the server-side parser.
 */
export async function streamAsk(body: unknown, handlers: AskStreamHandlers, signal?: AbortSignal): Promise<void> {
  try {
    const res = await fetch(`${BASE}/nodes/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok || !res.body) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error((errBody as { error?: string }).error ?? `Ask failed: HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx: number;
      while ((idx = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const line = frame.split("\n").find((l) => l.startsWith("data:"));
        if (!line) continue;
        try {
          handlers.onEvent(JSON.parse(line.slice(5).trim()) as AskEvent);
        } catch {
          // ignore malformed frame
        }
      }
    }
  } catch (err) {
    handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
  }
}
