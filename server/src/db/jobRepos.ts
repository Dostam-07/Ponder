import { and, asc, eq, lte, sql } from "drizzle-orm";
import { generationJobs, mediaAssets } from "./schema.js";
import type { Db } from "./client.js";

export type JobState = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface GenerationJob {
  id: string;
  canvas_id: string;
  kind: string;
  target_id: string | null;
  state: JobState;
  progress: number;
  stage: string;
  payload: unknown;
  result: unknown;
  error: string | null;
  cancel_requested: boolean;
  attempts: number;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
}

export interface MediaAsset {
  id: string;
  canvas_id: string;
  kind: string;
  title: string;
  mime: string;
  bytes: number;
  duration_ms: number | null;
  path: string;
  meta: Record<string, unknown>;
  created_at: number;
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

type JobRow = typeof generationJobs.$inferSelect;

function jobFromRow(r: JobRow): GenerationJob {
  return {
    id: r.id,
    canvas_id: r.canvas_id,
    kind: r.kind,
    target_id: r.target_id ?? null,
    state: r.state as JobState,
    progress: r.progress,
    stage: r.stage,
    payload: safeParse<unknown>(r.payload, {}),
    result: r.result ? safeParse<unknown>(r.result, null) : null,
    error: r.error ?? null,
    cancel_requested: r.cancel_requested,
    attempts: r.attempts,
    created_at: r.created_at,
    started_at: r.started_at ?? null,
    finished_at: r.finished_at ?? null,
  };
}

export class JobRepo {
  constructor(private db: Db) {}

  create(input: { id: string; canvas_id: string; kind: string; target_id?: string | null; payload?: unknown }): GenerationJob {
    const job = {
      id: input.id,
      canvas_id: input.canvas_id,
      kind: input.kind,
      target_id: input.target_id ?? null,
      state: "queued",
      progress: 0,
      stage: "Queued",
      payload: JSON.stringify(input.payload ?? {}),
      created_at: Date.now(),
    };
    this.db.insert(generationJobs).values(job).run();
    return this.get(input.id)!;
  }

  get(id: string): GenerationJob | undefined {
    const r = this.db.select().from(generationJobs).where(eq(generationJobs.id, id)).get();
    return r ? jobFromRow(r) : undefined;
  }

  listForCanvas(canvasId: string, limit = 50): GenerationJob[] {
    return this.db
      .select()
      .from(generationJobs)
      .where(eq(generationJobs.canvas_id, canvasId))
      .orderBy(sql`created_at DESC`)
      .limit(limit)
      .all()
      .map(jobFromRow);
  }

  /** Next queued job, oldest first. Claiming is a guarded update (single worker). */
  claimNext(): GenerationJob | undefined {
    const next = this.db
      .select({ id: generationJobs.id })
      .from(generationJobs)
      .where(eq(generationJobs.state, "queued"))
      .orderBy(asc(generationJobs.created_at))
      .limit(1)
      .get();
    if (!next) return undefined;
    const started = Date.now();
    const res = this.db
      .update(generationJobs)
      .set({ state: "running", started_at: started, attempts: sql`attempts + 1`, stage: "Starting", progress: 2 })
      .where(and(eq(generationJobs.id, next.id), eq(generationJobs.state, "queued")))
      .run();
    if (res.changes === 0) return undefined;
    return this.get(next.id);
  }

  progress(id: string, progress: number, stage?: string) {
    const clamped = Math.max(0, Math.min(100, Math.round(progress)));
    this.db
      .update(generationJobs)
      .set({ progress: clamped, ...(stage !== undefined ? { stage } : {}) })
      .where(and(eq(generationJobs.id, id), eq(generationJobs.state, "running")))
      .run();
  }

  succeed(id: string, result: unknown) {
    this.db
      .update(generationJobs)
      .set({ state: "succeeded", progress: 100, stage: "Done", result: JSON.stringify(result ?? null), finished_at: Date.now() })
      .where(eq(generationJobs.id, id))
      .run();
  }

  fail(id: string, message: string) {
    this.db
      .update(generationJobs)
      .set({ state: "failed", stage: "Failed", error: message.slice(0, 500), finished_at: Date.now() })
      .where(eq(generationJobs.id, id))
      .run();
  }

  cancel(id: string, message = "Cancelled") {
    this.db
      .update(generationJobs)
      .set({ state: "cancelled", stage: "Cancelled", error: message, finished_at: Date.now() })
      .where(eq(generationJobs.id, id))
      .run();
  }

  requestCancel(id: string): boolean {
    const r = this.db
      .update(generationJobs)
      .set({ cancel_requested: true, stage: "Cancelling" })
      .where(and(eq(generationJobs.id, id), sql`state IN ('queued','running')`))
      .run();
    return r.changes > 0;
  }

  /** Requeue a failed/cancelled job (max 2 automatic + manual retries). */
  requeue(id: string): GenerationJob | undefined {
    const job = this.get(id);
    if (!job || (job.state !== "failed" && job.state !== "cancelled")) return undefined;
    this.db
      .update(generationJobs)
      .set({ state: "queued", progress: 0, stage: "Queued", error: null, cancel_requested: false, finished_at: null })
      .where(eq(generationJobs.id, id))
      .run();
    return this.get(id);
  }

  /** A process restart can never resume a running handler: surface it as failed. */
  recoverInterrupted(): number {
    const r = this.db
      .update(generationJobs)
      .set({ state: "failed", stage: "Interrupted", error: "The server restarted while this job was running.", finished_at: Date.now() })
      .where(eq(generationJobs.state, "running"))
      .run();
    return r.changes;
  }

  activeCount(): number {
    const r = this.db
      .select({ n: sql<number>`COUNT(*)` })
      .from(generationJobs)
      .where(sql`state IN ('queued','running')`)
      .get();
    return r?.n ?? 0;
  }

  /** Cancel everything still queued/running for a workspace (used on canvas delete). */
  cancelForCanvas(canvasId: string) {
    this.db
      .update(generationJobs)
      .set({ state: "cancelled", stage: "Cancelled", error: "Workspace deleted", finished_at: Date.now() })
      .where(and(eq(generationJobs.canvas_id, canvasId), sql`state IN ('queued','running')`))
      .run();
  }
}

type MediaRow = typeof mediaAssets.$inferSelect;

function mediaFromRow(r: MediaRow): MediaAsset {
  return {
    id: r.id,
    canvas_id: r.canvas_id,
    kind: r.kind,
    title: r.title,
    mime: r.mime,
    bytes: r.bytes,
    duration_ms: r.duration_ms ?? null,
    path: r.path,
    meta: safeParse<Record<string, unknown>>(r.meta, {}),
    created_at: r.created_at,
  };
}

export class MediaRepo {
  constructor(private db: Db) {}

  insert(a: MediaAsset) {
    this.db
      .insert(mediaAssets)
      .values({
        id: a.id,
        canvas_id: a.canvas_id,
        kind: a.kind,
        title: a.title,
        mime: a.mime,
        bytes: a.bytes,
        duration_ms: a.duration_ms,
        path: a.path,
        meta: JSON.stringify(a.meta ?? {}),
        created_at: a.created_at,
      })
      .run();
  }

  get(id: string): MediaAsset | undefined {
    const r = this.db.select().from(mediaAssets).where(eq(mediaAssets.id, id)).get();
    return r ? mediaFromRow(r) : undefined;
  }

  listForCanvas(canvasId: string): MediaAsset[] {
    return this.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.canvas_id, canvasId))
      .orderBy(sql`created_at DESC`)
      .all()
      .map(mediaFromRow);
  }

  delete(id: string): MediaAsset | undefined {
    const asset = this.get(id);
    if (!asset) return undefined;
    this.db.delete(mediaAssets).where(eq(mediaAssets.id, id)).run();
    return asset;
  }

  /** Used by the boot sweep to find rows whose file vanished. */
  all(): MediaAsset[] {
    return this.db.select().from(mediaAssets).all().map(mediaFromRow);
  }

  /** Nothing here is "due"; kept explicit so future pruning has one place. */
  olderThan(cutoff: number): MediaAsset[] {
    return this.db.select().from(mediaAssets).where(lte(mediaAssets.created_at, cutoff)).all().map(mediaFromRow);
  }
}
