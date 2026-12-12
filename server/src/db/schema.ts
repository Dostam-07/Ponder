import { sqliteTable, text, integer, real, blob, primaryKey, index } from "drizzle-orm/sqlite-core";

export const canvases = sqliteTable("canvases", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  created_at: integer("created_at").notNull(),
  updated_at: integer("updated_at").notNull(),
});

export const nodes = sqliteTable("nodes", {
  id: text("id").primaryKey(),
  canvas_id: text("canvas_id")
    .notNull()
    .references(() => canvases.id, { onDelete: "cascade" }),
  parent_id: text("parent_id"),
  branch_origin: text("branch_origin").notNull(),
  status: text("status").notNull().default("pending"),
  title: text("title").notNull().default(""),
  question: text("question").notNull(),
  answer_text: text("answer_text").notNull().default(""),
  key_terms: text("key_terms").notNull().default("[]"), // JSON array
  suggested_followups: text("suggested_followups").notNull().default("[]"), // JSON array
  tags: text("tags").notNull().default("[]"), // JSON array
  visual_type: text("visual_type"), // VisualType | null
  visual_status: text("visual_status"), // VisualStatus | null
  visual_spec: text("visual_spec"), // JSON | null
  visual_error: text("visual_error"), // JSON: safe failure message/code | null
  position_x: real("position_x").notNull().default(0),
  position_y: real("position_y").notNull().default(0),
  width: real("width").notNull().default(420),
  collapsed: integer("collapsed", { mode: "boolean" }).notNull().default(false),
  saved_to_library: integer("saved_to_library", { mode: "boolean" }).notNull().default(false),
  model_used: text("model_used").notNull().default(""),
  web_search_used: integer("web_search_used", { mode: "boolean" }).notNull().default(false),
  context_summary: text("context_summary").notNull().default(""),
  mode: text("mode").notNull().default(""), // ThinkingMode | ""
  sources: text("sources").notNull().default("[]"), // JSON: SourceRef[]
  provenance: text("provenance"), // JSON: Provenance | null
  gaps: text("gaps").notNull().default("[]"), // JSON: KnowledgeGap[]
  material_id: text("material_id"),
  sections: text("sections").notNull().default("[]"), // JSON: [{heading, body}]
  note: text("note").notNull().default(""),
  important: integer("important", { mode: "boolean" }).notNull().default(false),
  review_due_at: integer("review_due_at").notNull(),
  review_interval_days: real("review_interval_days").notNull().default(1),
  review_ease: real("review_ease").notNull().default(2.5),
  review_stability: real("review_stability").notNull().default(0),
  review_difficulty: real("review_difficulty").notNull().default(0),
  review_last_reviewed_at: integer("review_last_reviewed_at"),
  review_times_reviewed: integer("review_times_reviewed").notNull().default(0),
  created_at: integer("created_at").notNull(),
  updated_at: integer("updated_at").notNull(),
});

export const appState = sqliteTable("app_state", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const libraryItems = sqliteTable("library_items", {
  id: text("id").primaryKey(),
  canvas_id: text("canvas_id").notNull(),
  node_id: text("node_id").notNull(),
  title: text("title").notNull(),
  question: text("question").notNull(),
  answer_text: text("answer_text").notNull(),
  visual_type: text("visual_type"),
  visual_spec: text("visual_spec"),
  tags: text("tags").notNull().default("[]"),
  saved_at: integer("saved_at").notNull(),
});

export const learningPaths = sqliteTable("learning_paths", {
  id: text("id").primaryKey(),
  canvas_id: text("canvas_id")
    .notNull()
    .references(() => canvases.id, { onDelete: "cascade" }),
  source_id: text("source_id"),
  title: text("title").notNull(),
  goal: text("goal").notNull().default(""),
  sections: text("sections").notNull().default("[]"), // JSON: PathSection[]
  created_at: integer("created_at").notNull(),
});

export const practiceAttempts = sqliteTable("practice_attempts", {
  id: text("id").primaryKey(),
  node_id: text("node_id"),
  canvas_id: text("canvas_id")
    .notNull()
    .references(() => canvases.id, { onDelete: "cascade" }),
  exercise: text("exercise").notNull(), // JSON Exercise
  response: text("response"), // JSON-encoded response
  correct: integer("correct"), // null = ungraded/skipped
  graded: text("graded"), // JSON GradeResult
  created_at: integer("created_at").notNull(),
});

export const knowledgeCards = sqliteTable("knowledge_cards", {
  id: text("id").primaryKey(),
  node_id: text("node_id"),
  canvas_id: text("canvas_id")
    .notNull()
    .references(() => canvases.id, { onDelete: "cascade" }),
  concept: text("concept").notNull(),
  explanation: text("explanation").notNull().default(""),
  example: text("example").notNull().default(""),
  source: text("source").notNull().default(""),
  notes: text("notes").notNull().default(""),
  due_at: integer("due_at").notNull(),
  times_reviewed: integer("times_reviewed").notNull().default(0),
  last_reviewed_at: integer("last_reviewed_at"),
  created_at: integer("created_at").notNull(),
});

export const sourceMaterials = sqliteTable("source_materials", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  content: text("content").notNull().default(""),
  char_count: integer("char_count").notNull().default(0),
  canvas_id: text("canvas_id")
    .notNull()
    .references(() => canvases.id, { onDelete: "cascade" }),
  summary: text("summary").notNull().default(""),
  key_points: text("key_points").notNull().default("[]"), // JSON: string[]
  concepts: text("concepts").notNull().default("[]"), // JSON: string[]
  indexed_at: integer("indexed_at"),
  chunk_count: integer("chunk_count").notNull().default(0),
  /** JSON: [{page,start,end}] for documents that carry pages (PDF). */
  page_map: text("page_map").notNull().default("[]"),
  /** JSON: [{start,end,at_ms}] for transcribed recordings. */
  time_map: text("time_map").notNull().default("[]"),
  audio_path: text("audio_path"),
  created_at: integer("created_at").notNull(),
});

/** Passages of a source, optional embeddings, always workspace-owned (P0.5). */
export const materialChunks = sqliteTable(
  "material_chunks",
  {
    id: text("id").primaryKey(),
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    material_id: text("material_id")
      .notNull()
      .references(() => sourceMaterials.id, { onDelete: "cascade" }),
    ord: integer("ord").notNull(),
    text: text("text").notNull(),
    start_char: integer("start_char").notNull().default(0),
    end_char: integer("end_char").notNull().default(0),
    embedding: blob("embedding", { mode: "buffer" }),
    page: integer("page"),
    time_ms: integer("time_ms"),
    embedding_model: text("embedding_model"),
    dims: integer("dims"),
    created_at: integer("created_at").notNull(),
  },
  (t) => ({
    materialIdx: index("idx_chunks_material").on(t.material_id, t.ord),
    canvasIdx: index("idx_chunks_canvas").on(t.canvas_id),
  }),
);

export const conceptLinks = sqliteTable("concept_links", {
  id: text("id").primaryKey(),
  canvas_id: text("canvas_id")
    .notNull()
    .references(() => canvases.id, { onDelete: "cascade" }),
  source: text("source")
    .notNull()
    .references(() => nodes.id, { onDelete: "cascade" }),
  target: text("target")
    .notNull()
    .references(() => nodes.id, { onDelete: "cascade" }),
  label: text("label").notNull().default(""),
  created_at: integer("created_at").notNull(),
});

export const artifacts = sqliteTable("artifacts", {
  id: text("id").primaryKey(),
  canvas_id: text("canvas_id")
    .notNull()
    .references(() => canvases.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  content: text("content").notNull().default("{}"), // JSON: ArtifactContent
  node_count: integer("node_count").notNull().default(0),
  created_at: integer("created_at").notNull(),
});

export const conceptMastery = sqliteTable(
  "concept_mastery",
  {
    // Mastery is per workspace: the same concept in two tabs is two independent rows.
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    concept: text("concept").notNull(), // canonicalized lowercase concept key
    review_state: text("review_state").notNull().default("{}"), // JSON: ReviewState (full FSRS)
    due_at: integer("due_at").notNull(), // denormalized for the due(now) query
    times_reviewed: integer("times_reviewed").notNull().default(0),
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.canvas_id, t.concept] }),
    dueIdx: index("idx_concept_due").on(t.canvas_id, t.due_at),
  }),
);

export const courses = sqliteTable(
  "courses",
  {
    id: text("id").primaryKey(),
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    source_id: text("source_id"),
    title: text("title").notNull(),
    goal: text("goal").notNull().default(""),
    status: text("status").notNull().default("draft"), // draft|generating|active|completed
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
  },
  (t) => ({ canvasIdx: index("idx_courses_canvas").on(t.canvas_id, t.updated_at) }),
);

export const courseModules = sqliteTable(
  "course_modules",
  {
    id: text("id").primaryKey(),
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    course_id: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    ord: integer("ord").notNull(),
    title: text("title").notNull(),
  },
  (t) => ({ courseIdx: index("idx_modules_course").on(t.course_id, t.ord) }),
);

export const lessons = sqliteTable(
  "lessons",
  {
    id: text("id").primaryKey(),
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    course_id: text("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    module_id: text("module_id")
      .notNull()
      .references(() => courseModules.id, { onDelete: "cascade" }),
    ord: integer("ord").notNull(),
    title: text("title").notNull(),
    objective: text("objective").notNull().default(""),
    est_minutes: integer("est_minutes").notNull().default(3),
    status: text("status").notNull().default("planned"), // planned|generating|ready|failed
    content: text("content"), // JSON: LessonContent
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
  },
  (t) => ({ courseIdx: index("idx_lessons_course").on(t.course_id, t.ord) }),
);

export const lessonPrerequisites = sqliteTable(
  "lesson_prerequisites",
  {
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    lesson_id: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    prerequisite_lesson_id: text("prerequisite_lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
  },
  (t) => ({ pk: primaryKey({ columns: [t.lesson_id, t.prerequisite_lesson_id] }) }),
);

export const remedialLessons = sqliteTable(
  "remedial_lessons",
  {
    id: text("id").primaryKey(),
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    concept: text("concept").notNull(),
    /** Kept as a plain id: deleting a lesson must not delete the explanation. */
    source_lesson_id: text("source_lesson_id"),
    /** JSON LessonBlock[] and BlockCitation[]; validated when written. */
    blocks: text("blocks").notNull(),
    citations: text("citations").notNull().default("[]"),
    created_at: integer("created_at").notNull(),
  },
  (t) => ({ lookup: index("idx_remedial_lookup").on(t.canvas_id, t.source_lesson_id, t.concept) }),
);

export const lessonProgress = sqliteTable(
  "lesson_progress",
  {
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    lesson_id: text("lesson_id")
      .notNull()
      .references(() => lessons.id, { onDelete: "cascade" }),
    read_at: integer("read_at"),
    completed_at: integer("completed_at"),
    /** Set when the learner chose "open anyway" on a prerequisite-locked lesson. */
    unlocked_at: integer("unlocked_at"),
  },
  (t) => ({ pk: primaryKey({ columns: [t.canvas_id, t.lesson_id] }) }),
);

/** Answers to in-video / in-lesson checkpoints, always workspace-owned. */
export const checkpointAttempts = sqliteTable(
  "checkpoint_attempts",
  {
    id: text("id").primaryKey(),
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    source_kind: text("source_kind").notNull(), // video|lesson
    source_id: text("source_id").notNull(),
    ord: integer("ord").notNull(),
    concept: text("concept").notNull(),
    prompt: text("prompt").notNull(),
    answer: text("answer").notNull(),
    verdict: text("verdict").notNull(),
    score: real("score").notNull().default(0),
    feedback: text("feedback").notNull().default(" "),
    created_at: integer("created_at").notNull(),
  },
  (t) => ({ sourceIdx: index("idx_attempts_source").on(t.canvas_id, t.source_kind, t.source_id) }),
);

export const mediaAssets = sqliteTable(
  "media_assets",
  {
    id: text("id").primaryKey(),
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // podcast | video | image | transcript
    title: text("title").notNull().default(""),
    mime: text("mime").notNull(),
    bytes: integer("bytes").notNull().default(0),
    duration_ms: integer("duration_ms"),
    /** Path relative to the media root (never absolute, never user-controlled). */
    path: text("path").notNull(),
    meta: text("meta").notNull().default("{}"),
    created_at: integer("created_at").notNull(),
  },
  (t) => ({
    canvasIdx: index("idx_media_canvas").on(t.canvas_id, t.created_at),
  }),
);

export const generationJobs = sqliteTable(
  "generation_jobs",
  {
    id: text("id").primaryKey(),
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    target_id: text("target_id"),
    state: text("state").notNull().default("queued"), // queued|running|succeeded|failed|cancelled
    progress: integer("progress").notNull().default(0),
    stage: text("stage").notNull().default(""),
    payload: text("payload").notNull().default("{}"),
    result: text("result"),
    error: text("error"),
    cancel_requested: integer("cancel_requested", { mode: "boolean" }).notNull().default(false),
    attempts: integer("attempts").notNull().default(0),
    created_at: integer("created_at").notNull(),
    started_at: integer("started_at"),
    finished_at: integer("finished_at"),
  },
  (t) => ({
    canvasIdx: index("idx_jobs_canvas").on(t.canvas_id, t.created_at),
    stateIdx: index("idx_jobs_state").on(t.state, t.created_at),
  }),
);

export const thinkingMaps = sqliteTable("thinking_maps", {
  id: text("id").primaryKey(),
  canvas_id: text("canvas_id")
    .notNull()
    .references(() => canvases.id, { onDelete: "cascade" }),
  topic: text("topic").notNull().default(""),
  title: text("title").notNull(),
  rationale: text("rationale").notNull().default(""),
  branches: text("branches").notNull().default("[]"), // JSON: MapBranch[]
  created_at: integer("created_at").notNull(),
});

/** P2.5: authorised local-bridge calls, kept per workspace and read newest first. */
export const bridgeCalls = sqliteTable(
  "bridge_calls",
  {
    id: text("id").primaryKey(),
    canvas_id: text("canvas_id")
      .notNull()
      .references(() => canvases.id, { onDelete: "cascade" }),
    at: integer("at").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    status: integer("status").notNull(),
    detail: text("detail").notNull().default(""),
  },
  (t) => ({ byCanvas: index("idx_bridge_calls_canvas").on(t.canvas_id, t.at) }),
);
