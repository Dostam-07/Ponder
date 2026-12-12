import type { Sqlite } from "./client.js";

/**
 * A real workspace for records that predate workspace scoping (a NULL canvas_id).
 * Nothing is invented: it is a normal canvas the learner can rename or delete.
 */
export const IMPORTED_CANVAS_ID = "00000000-0000-4000-8000-000000000001";

type Col = { name: string; notnull: number };

function cols(sqlite: Sqlite, table: string): Col[] {
  try {
    return sqlite.prepare(`PRAGMA table_info(${table})`).all() as Col[];
  } catch {
    return [];
  }
}

function has(sqlite: Sqlite, table: string, column: string): boolean {
  return cols(sqlite, table).some((c) => c.name === column);
}

function missingNotNull(sqlite: Sqlite, table: string, column: string): boolean {
  const c = cols(sqlite, table).find((x) => x.name === column);
  return !!c && c.notnull === 0;
}

/**
 * v7 - workspace scoping for learning records.
 *
 * Before this migration, a concept's FSRS state was keyed by the concept name
 * alone (shared across every canvas), source materials could be "global"
 * (canvas_id NULL, injected into every workspace), and cards/attempts could
 * carry a NULL canvas. This rebuilds the three tables with a NOT NULL
 * canvas_id + FK, and rebuilds concept_mastery with a composite
 * (canvas_id, concept) primary key.
 *
 * Existing rows are preserved:
 *  - cards / attempts: canvas inferred from their node, else the Imported canvas
 *  - materials:      attached to the Imported canvas (never silently shared)
 *  - mastery:        carried over only when the concept maps to exactly ONE canvas
 *                    (ambiguous legacy rows are kept aside, never guessed)
 *
 * Idempotent: a second run detects the scoped schema and returns immediately.
 */
export function migrateScopedLearning(sqlite: Sqlite): void {
  const masteryNeedsScope = has(sqlite, "concept_mastery", "concept") && !has(sqlite, "concept_mastery", "canvas_id");
  const cardsNeedScope = missingNotNull(sqlite, "knowledge_cards", "canvas_id");
  const materialsNeedScope = missingNotNull(sqlite, "source_materials", "canvas_id");
  const attemptsNeedScope = missingNotNull(sqlite, "practice_attempts", "canvas_id");
  if (!masteryNeedsScope && !cardsNeedScope && !materialsNeedScope && !attemptsNeedScope) return;

  const hasNull =
    sqlite.prepare("SELECT 1 FROM knowledge_cards WHERE canvas_id IS NULL LIMIT 1").get() != null ||
    sqlite.prepare("SELECT 1 FROM source_materials WHERE canvas_id IS NULL LIMIT 1").get() != null ||
    sqlite.prepare("SELECT 1 FROM practice_attempts WHERE canvas_id IS NULL LIMIT 1").get() != null;

  if (hasNull) {
    const now = Date.now();
    sqlite
      .prepare("INSERT OR IGNORE INTO canvases (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)")
      .run(IMPORTED_CANVAS_ID, "Imported sources", now, now);
  }

  // Legacy mastery rows that cannot be mapped to exactly one workspace are kept
  // in a backup table so nothing is destroyed silently.
  if (masteryNeedsScope) {
    const legacyCount = (sqlite.prepare("SELECT COUNT(*) AS n FROM concept_mastery").get() as { n: number }).n;
    if (legacyCount > 0) {
      sqlite.exec(`DROP TABLE IF EXISTS concept_mastery_legacy;
        CREATE TABLE concept_mastery_legacy AS SELECT * FROM concept_mastery;`);
    }
  }

  sqlite.pragma("foreign_keys = OFF");
  try {
    sqlite.exec("BEGIN");
    try {
      if (cardsNeedScope) rebuildCards(sqlite);
      if (materialsNeedScope) rebuildMaterials(sqlite);
      if (attemptsNeedScope) rebuildAttempts(sqlite);
      if (masteryNeedsScope) rebuildMastery(sqlite);
      sqlite.exec("COMMIT");
    } catch (err) {
      sqlite.exec("ROLLBACK");
      throw err;
    }
  } finally {
    sqlite.pragma("foreign_keys = ON");
  }

  const violations = sqlite.pragma("foreign_key_check") as unknown[];
  if (Array.isArray(violations) && violations.length > 0) {
    console.warn(`[migrate] ${violations.length} foreign-key violation(s) remain after scoping migration`);
  }
}

function rebuildCards(sqlite: Sqlite): void {
  sqlite.exec(`
    ALTER TABLE knowledge_cards RENAME TO knowledge_cards_old;
    CREATE TABLE knowledge_cards (
      id TEXT PRIMARY KEY,
      node_id TEXT,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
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
    INSERT INTO knowledge_cards (id, node_id, canvas_id, concept, explanation, example, source, notes, due_at, times_reviewed, last_reviewed_at, created_at)
    SELECT o.id, o.node_id,
           COALESCE(o.canvas_id, (SELECT n.canvas_id FROM nodes n WHERE n.id = o.node_id), '${IMPORTED_CANVAS_ID}'),
           o.concept, o.explanation, o.example, o.source, o.notes, o.due_at, o.times_reviewed, o.last_reviewed_at, o.created_at
    FROM knowledge_cards_old o;
    DROP TABLE knowledge_cards_old;
    CREATE INDEX IF NOT EXISTS idx_cards_due ON knowledge_cards(due_at);
    CREATE INDEX IF NOT EXISTS idx_cards_canvas ON knowledge_cards(canvas_id, due_at);
  `);
}

function rebuildMaterials(sqlite: Sqlite): void {
  sqlite.exec(`
    ALTER TABLE source_materials RENAME TO source_materials_old;
    CREATE TABLE source_materials (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      char_count INTEGER NOT NULL DEFAULT 0,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      summary TEXT NOT NULL DEFAULT '',
      key_points TEXT NOT NULL DEFAULT '[]',
      concepts TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL
    );
    INSERT INTO source_materials (id, kind, title, content, char_count, canvas_id, summary, key_points, concepts, created_at)
    SELECT o.id, o.kind, o.title, o.content, o.char_count,
           COALESCE(o.canvas_id, '${IMPORTED_CANVAS_ID}'),
           o.summary, o.key_points, o.concepts, o.created_at
    FROM source_materials_old o;
    DROP TABLE source_materials_old;
    CREATE INDEX IF NOT EXISTS idx_materials_canvas ON source_materials(canvas_id);
  `);
}

function rebuildAttempts(sqlite: Sqlite): void {
  sqlite.exec(`
    ALTER TABLE practice_attempts RENAME TO practice_attempts_old;
    CREATE TABLE practice_attempts (
      id TEXT PRIMARY KEY,
      node_id TEXT,
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      exercise TEXT NOT NULL,
      response TEXT,
      correct INTEGER,
      graded TEXT,
      created_at INTEGER NOT NULL
    );
    INSERT INTO practice_attempts (id, node_id, canvas_id, exercise, response, correct, graded, created_at)
    SELECT o.id, o.node_id,
           COALESCE(o.canvas_id, (SELECT n.canvas_id FROM nodes n WHERE n.id = o.node_id), '${IMPORTED_CANVAS_ID}'),
           o.exercise, o.response, o.correct, o.graded, o.created_at
    FROM practice_attempts_old o;
    DROP TABLE practice_attempts_old;
    CREATE INDEX IF NOT EXISTS idx_attempts_canvas ON practice_attempts(canvas_id);
  `);
}

function rebuildMastery(sqlite: Sqlite): void {
  const dropped = sqlite
    .prepare(
      `SELECT COUNT(*) AS n FROM concept_mastery cm
       WHERE NOT EXISTS (
         SELECT 1 FROM (
           SELECT lower(trim(n.title)) AS k
           FROM nodes n
           WHERE n.status = 'complete' AND trim(n.title) <> ''
           GROUP BY lower(trim(n.title))
           HAVING COUNT(DISTINCT n.canvas_id) = 1
         ) m WHERE m.k = lower(trim(cm.concept))
       )`,
    )
    .get() as { n: number };

  sqlite.exec(`
    ALTER TABLE concept_mastery RENAME TO concept_mastery_old;
    CREATE TABLE concept_mastery (
      canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
      concept TEXT NOT NULL,
      review_state TEXT NOT NULL DEFAULT '{}',
      due_at INTEGER NOT NULL,
      times_reviewed INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (canvas_id, concept)
    );
    INSERT INTO concept_mastery (canvas_id, concept, review_state, due_at, times_reviewed, created_at, updated_at)
    SELECT m.canvas_id, cm.concept, cm.review_state, cm.due_at, cm.times_reviewed, cm.created_at, cm.updated_at
    FROM concept_mastery_old cm
    JOIN (
      SELECT lower(trim(n.title)) AS k, MIN(n.canvas_id) AS canvas_id
      FROM nodes n
      WHERE n.status = 'complete' AND trim(n.title) <> ''
      GROUP BY lower(trim(n.title))
      HAVING COUNT(DISTINCT n.canvas_id) = 1
    ) m ON m.k = lower(trim(cm.concept));
    DROP TABLE concept_mastery_old;
    CREATE INDEX IF NOT EXISTS idx_concept_due ON concept_mastery(canvas_id, due_at);
  `);

  if (dropped.n > 0) {
    console.warn(
      `[migrate] ${dropped.n} legacy concept-mastery row(s) could not be tied to exactly one workspace; kept in concept_mastery_legacy and not used.`,
    );
  }
}
