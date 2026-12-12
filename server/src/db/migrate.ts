import type { Sqlite } from "./client.js";
import { migrateScopedLearning } from "./migrateScopedLearning.js";

/**
 * Retrieval columns on source_materials. Run before AND after the scoped-learning
 * rebuild: that rebuild recreates the table, which drops columns added earlier.
 */
function ensureMaterialIndexColumns(sqlite: Sqlite): void {
  const cols = sqlite.prepare("PRAGMA table_info(source_materials)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "indexed_at")) sqlite.exec("ALTER TABLE source_materials ADD COLUMN indexed_at INTEGER");
  if (!cols.some((c) => c.name === "chunk_count")) sqlite.exec("ALTER TABLE source_materials ADD COLUMN chunk_count INTEGER NOT NULL DEFAULT 0");
  if (!cols.some((c) => c.name === "page_map")) sqlite.exec("ALTER TABLE source_materials ADD COLUMN page_map TEXT NOT NULL DEFAULT '[]'");
  if (!cols.some((c) => c.name === "time_map")) sqlite.exec("ALTER TABLE source_materials ADD COLUMN time_map TEXT NOT NULL DEFAULT '[]'");
  if (!cols.some((c) => c.name === "audio_path")) sqlite.exec("ALTER TABLE source_materials ADD COLUMN audio_path TEXT");
}

/** Answers to in-video / in-lesson checkpoints (workspace-owned). */
/** Prerequisite overrides arrived after v9; add the column on existing installs. */
function ensureLessonProgressColumns(sqlite: Sqlite): void {
  const cols = sqlite.prepare("PRAGMA table_info(lesson_progress)").all() as { name: string }[];
  if (cols.length > 0 && !cols.some((c) => c.name === "unlocked_at")) {
    sqlite.exec("ALTER TABLE lesson_progress ADD COLUMN unlocked_at INTEGER");
  }
}

function ensurePrereqTable(sqlite: Sqlite): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS lesson_prerequisites (
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      prerequisite_lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      PRIMARY KEY (lesson_id, prerequisite_lesson_id)
    );
    CREATE INDEX IF NOT EXISTS idx_prereq_lesson ON lesson_prerequisites(canvas_id, lesson_id);
  `);
}

function ensureRemedialTable(sqlite: Sqlite): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS remedial_lessons (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      concept TEXT NOT NULL,
      source_lesson_id TEXT,
      blocks TEXT NOT NULL,
      citations TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_remedial_lookup ON remedial_lessons(canvas_id, source_lesson_id, concept);
  `);
}

function ensureCheckpointTable(sqlite: Sqlite): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS checkpoint_attempts (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      source_kind TEXT NOT NULL,
      source_id TEXT NOT NULL,
      ord INTEGER NOT NULL,
      concept TEXT NOT NULL,
      prompt TEXT NOT NULL,
      answer TEXT NOT NULL,
      verdict TEXT NOT NULL,
      score REAL NOT NULL DEFAULT 0,
      feedback TEXT NOT NULL DEFAULT ' ',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_source ON checkpoint_attempts(canvas_id, source_kind, source_id);
  `);
}

/** Chunks table, repaired if an older attempt left its FK pointing at a renamed table. */
/** Graded exam answers, kept so results survive a reload and feed analytics. */
function ensureExamTable(sqlite: Sqlite): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS exam_results (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      topic TEXT NOT NULL,
      concept TEXT NOT NULL DEFAULT '',
      question TEXT NOT NULL DEFAULT '',
      response TEXT NOT NULL DEFAULT '',
      correct INTEGER NOT NULL DEFAULT 0,
      partial INTEGER NOT NULL DEFAULT 0,
      score REAL NOT NULL DEFAULT 0,
      feedback TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_exam_canvas ON exam_results(canvas_id, created_at);
  `);
}

function ensureChunksTable(sqlite: Sqlite): void {
  const row = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'material_chunks'").get() as
    | { sql?: string }
    | undefined;
  if (row?.sql && /source_materials_old/.test(row.sql)) sqlite.exec("DROP TABLE material_chunks");
  // Older installs created this table before page locators existed.
  const current = sqlite.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'material_chunks'").get() as
    | { sql?: string }
    | undefined;
  if (current?.sql && !/\bpage\b/i.test(current.sql)) sqlite.exec("ALTER TABLE material_chunks ADD COLUMN page INTEGER");
  if (current?.sql && !/\btime_ms\b/i.test(current.sql)) sqlite.exec("ALTER TABLE material_chunks ADD COLUMN time_ms INTEGER");
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS material_chunks (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      material_id TEXT NOT NULL REFERENCES source_materials(id) ON DELETE CASCADE,
      ord INTEGER NOT NULL,
      text TEXT NOT NULL,
      start_char INTEGER NOT NULL DEFAULT 0,
      end_char INTEGER NOT NULL DEFAULT 0,
      embedding BLOB,
      page INTEGER,
      time_ms INTEGER,
      embedding_model TEXT,
      dims INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chunks_material ON material_chunks(material_id, ord);
    CREATE INDEX IF NOT EXISTS idx_chunks_canvas ON material_chunks(canvas_id);
  `);
}

/**
 * Initial schema (v1). Matches server/src/db/schema.ts exactly.
 * Idempotent: safe to run on every startup.
 */
export function runMigrations(sqlite: Sqlite): void {
  sqlite.pragma("foreign_keys = ON");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS canvases (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS nodes (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      parent_id TEXT,
      branch_origin TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      title TEXT NOT NULL DEFAULT '',
      question TEXT NOT NULL,
      answer_text TEXT NOT NULL DEFAULT '',
      key_terms TEXT NOT NULL DEFAULT '[]',
      suggested_followups TEXT NOT NULL DEFAULT '[]',
      tags TEXT NOT NULL DEFAULT '[]',
      visual_type TEXT,
      visual_status TEXT,
      visual_spec TEXT,
      position_x REAL NOT NULL DEFAULT 0,
      position_y REAL NOT NULL DEFAULT 0,
      width REAL NOT NULL DEFAULT 420,
      collapsed INTEGER NOT NULL DEFAULT 0,
      saved_to_library INTEGER NOT NULL DEFAULT 0,
      model_used TEXT NOT NULL DEFAULT '',
      web_search_used INTEGER NOT NULL DEFAULT 0,
      context_summary TEXT NOT NULL DEFAULT '',
      review_due_at INTEGER NOT NULL,
      review_interval_days REAL NOT NULL DEFAULT 1,
      review_ease REAL NOT NULL DEFAULT 2.5,
      review_stability REAL NOT NULL DEFAULT 0,
      review_difficulty REAL NOT NULL DEFAULT 0,
      review_last_reviewed_at INTEGER,
      review_times_reviewed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_nodes_canvas ON nodes(canvas_id);
    CREATE INDEX IF NOT EXISTS idx_nodes_parent ON nodes(parent_id);
    CREATE INDEX IF NOT EXISTS idx_nodes_due ON nodes(review_due_at);

    CREATE TABLE IF NOT EXISTS app_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS library_items (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL,
      node_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      question TEXT NOT NULL DEFAULT '',
      answer_text TEXT NOT NULL DEFAULT '',
      visual_type TEXT,
      visual_spec TEXT,
      tags TEXT NOT NULL DEFAULT '[]',
      saved_at INTEGER NOT NULL
    );
  `);

  // ---- v2: learning layer (paths, exercises, cards, materials, links, node extras) ----
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS learning_paths (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      source_id TEXT,
      title TEXT NOT NULL,
      goal TEXT NOT NULL DEFAULT '',
      sections TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS practice_attempts (
      id TEXT PRIMARY KEY,
      node_id TEXT,
      canvas_id TEXT,
      exercise TEXT NOT NULL,
      response TEXT,
      correct INTEGER,
      graded TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_concept ON practice_attempts(graded);

    CREATE TABLE IF NOT EXISTS knowledge_cards (
      id TEXT PRIMARY KEY,
      node_id TEXT,
      canvas_id TEXT,
      concept TEXT NOT NULL,
      explanation TEXT NOT NULL DEFAULT '',
      example TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      due_at INTEGER NOT NULL,
      times_reviewed INTEGER NOT NULL DEFAULT 0,
      last_reviewed_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_cards_due ON knowledge_cards(due_at);

    CREATE TABLE IF NOT EXISTS source_materials (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      char_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS concept_links (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      source TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
      target TEXT NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );
  `);

  // additive column migrations (skip when already present)
  const TABLES = new Set(["canvases", "nodes", "app_state", "library_items", "learning_paths", "practice_attempts", "knowledge_cards", "source_materials", "concept_links", "thinking_maps"]);
  const cols = (table: string): string[] =>
    (sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  const addCol = (table: string, ddl: string) => {
    if (!TABLES.has(table)) throw new Error(`addCol: unknown table ${table}`);
    const name = ddl.split(" ")[0]!;
    if (!cols(table).includes(name)) sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl};`);
  };
  addCol("nodes", "material_id TEXT");
  addCol("nodes", "sections TEXT NOT NULL DEFAULT '[]'");
  addCol("nodes", "note TEXT NOT NULL DEFAULT ''");
  addCol("nodes", "important INTEGER NOT NULL DEFAULT 0");
  addCol("nodes", "visual_error TEXT");

  // ---- v3: thinking layer (modes, sources, gaps, thinking maps) ----
  addCol("nodes", "mode TEXT NOT NULL DEFAULT ''");
  addCol("nodes", "sources TEXT NOT NULL DEFAULT '[]'");
  addCol("nodes", "gaps TEXT NOT NULL DEFAULT '[]'");

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS thinking_maps (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      topic TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      rationale TEXT NOT NULL DEFAULT '',
      branches TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_maps_canvas ON thinking_maps(canvas_id);
  `);

  // ---- v4: research workspace — claim provenance + source metadata (roadmap: sources) ----
  addCol("nodes", "provenance TEXT");
  addCol("source_materials", "canvas_id TEXT");
  addCol("source_materials", "summary TEXT NOT NULL DEFAULT ''");
  addCol("source_materials", "key_points TEXT NOT NULL DEFAULT '[]'");
  addCol("source_materials", "concepts TEXT NOT NULL DEFAULT '[]'");

  // ---- v5: artifacts generated from real canvas nodes (roadmap: artifacts) ----
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS artifacts (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '{}',
      node_count INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_artifacts_canvas ON artifacts(canvas_id);
  `);

  // ---- v6: per-concept FSRS mastery so weak topics resurface (roadmap: spaced review) ----
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS concept_mastery (
      concept TEXT PRIMARY KEY,
      review_state TEXT NOT NULL DEFAULT '{}',
      due_at INTEGER NOT NULL,
      times_reviewed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_concept_due ON concept_mastery(due_at);
  `);

  // ---- v10: chunks + embeddings for retrieval (workspace-owned) ----
  // Created at the END of runMigrations: the scoped rebuild below renames
  // source_materials, and a foreign key made before that rename would point at
  // the dropped *_old table.
  ensureMaterialIndexColumns(sqlite);

  // ---- v9: courses, modules, lessons, progress (workspace-owned) ----
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      source_id TEXT,
      title TEXT NOT NULL,
      goal TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_courses_canvas ON courses(canvas_id, updated_at);

    CREATE TABLE IF NOT EXISTS course_modules (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      ord INTEGER NOT NULL,
      title TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_modules_course ON course_modules(course_id, ord);

    CREATE TABLE IF NOT EXISTS lessons (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      course_id TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
      module_id TEXT NOT NULL REFERENCES course_modules(id) ON DELETE CASCADE,
      ord INTEGER NOT NULL,
      title TEXT NOT NULL,
      objective TEXT NOT NULL DEFAULT '',
      est_minutes INTEGER NOT NULL DEFAULT 3,
      status TEXT NOT NULL DEFAULT 'planned',
      content TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_lessons_course ON lessons(course_id, ord);

    CREATE TABLE IF NOT EXISTS lesson_progress (
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
      read_at INTEGER,
      completed_at INTEGER,
      unlocked_at INTEGER,
      PRIMARY KEY (canvas_id, lesson_id)
    );
  `);

  // ---- v8: media assets + asynchronous generation jobs (both workspace-owned) ----
  sqlite.exec(`

    CREATE TABLE IF NOT EXISTS bridge_calls (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      at INTEGER NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status INTEGER NOT NULL,
      detail TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_bridge_calls_canvas ON bridge_calls(canvas_id, at);
    CREATE TABLE IF NOT EXISTS media_assets (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER,
      path TEXT NOT NULL,
      meta TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_media_canvas ON media_assets(canvas_id, created_at);

    CREATE TABLE IF NOT EXISTS generation_jobs (
      id TEXT PRIMARY KEY,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      target_id TEXT,
      state TEXT NOT NULL DEFAULT 'queued',
      progress INTEGER NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT '',
      payload TEXT NOT NULL DEFAULT '{}',
      result TEXT,
      error TEXT,
      cancel_requested INTEGER NOT NULL DEFAULT 0,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      finished_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_jobs_canvas ON generation_jobs(canvas_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_jobs_state ON generation_jobs(state, created_at);
  `);

  // ---- v7: workspace scoping for learning records (isolation hardening) ----
  // Rebuilds cards/materials/attempts with NOT NULL canvas_id and mastery with a
  // composite (canvas_id, concept) key. Idempotent; preserves and never shares data.
  migrateScopedLearning(sqlite);
  ensureMaterialIndexColumns(sqlite);
  ensureChunksTable(sqlite);
  ensureCheckpointTable(sqlite);
  ensureExamTable(sqlite);
  ensureLessonProgressColumns(sqlite);
  ensureRemedialTable(sqlite);
  ensurePrereqTable(sqlite);
}
