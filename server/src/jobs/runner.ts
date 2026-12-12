import type { GenerationJob, JobRepo } from "../db/jobRepos.js";
import type { MediaStore } from "../media/store.js";

export interface JobContext {
  job: GenerationJob;
  canvasId: string;
  payload: Record<string, unknown>;
  signal: AbortSignal;
  /** Report progress (0-100) and the human stage currently running. */
  progress: (percent: number, stage?: string) => void;
  /** Scratch space for this job; always removed when the job ends. */
  scratchDir: string;
  media: MediaStore;
}

export type JobHandler = (ctx: JobContext) => Promise<unknown>;

/**
 * One in-process worker for generation jobs.
 *
 * A single-user local app does not need a broker: SQLite holds the queue and one
 * loop claims one job at a time (media rendering is CPU-bound anyway). Progress,
 * cancellation and interruption are durable, so the UI always shows a real state.
 */
export class JobRunner {
  private handlers = new Map<string, JobHandler>();
  private timers = new Set<ReturnType<typeof setInterval>>();
  private controllers = new Map<string, AbortController>();
  private busy = false;
  private currentJobId: string | null = null;
  private lastProgressAt = new Map<string, number>();
  private defaultInterval = 300;

  constructor(
    private jobs: JobRepo,
    private media: MediaStore,
  ) {}

  register(kind: string, handler: JobHandler): void {
    this.handlers.set(kind, handler);
  }

  registeredKinds(): string[] {
    return [...this.handlers.keys()].sort();
  }

  /** Mark jobs left running by a previous process as failed; clean scratch dirs. */
  recover(): { interrupted: number; scratchRemoved: number } {
    const interrupted = this.jobs.recoverInterrupted();
    // Any `job-*` scratch directory belongs to a process that is no longer
    // running, so the sweep is safe and idempotent.
    const scratchRemoved = this.media.sweepScratch();
    return { interrupted, scratchRemoved };
  }

  start(intervalMs = this.defaultInterval): void {
    if (this.timers.size > 0) return;
    const timer = setInterval(() => {
      void this.runOnce();
    }, intervalMs);
    timer.unref?.();
    this.timers.add(timer);
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers.clear();
    for (const c of this.controllers.values()) c.abort();
    this.controllers.clear();
  }

  /** Cancel a queued or running job. Returns false when it is already finished. */
  cancel(jobId: string): boolean {
    const ok = this.jobs.requestCancel(jobId);
    const ctrl = this.controllers.get(jobId);
    if (ctrl) ctrl.abort();
    if (!ctrl && ok) {
      // Queued job: nothing is running, so it can be marked immediately.
      const job = this.jobs.get(jobId);
      if (job && job.state === "queued") {
        this.jobs.cancel(jobId);
        return true;
      }
    }
    return ok;
  }

  get runningJobId(): string | null {
    return this.currentJobId;
  }

  /** Claim and execute one job. Returns true when a job was processed. */
  async runOnce(): Promise<boolean> {
    if (this.busy) return false;
    this.busy = true;
    this.currentJobId = null;
    try {
      const job = this.jobs.claimNext();
      if (!job) return false;
      this.currentJobId = job.id;
      await this.execute(job);
      return true;
    } finally {
      this.busy = false;
      this.currentJobId = null;
    }
  }

  private async execute(job: GenerationJob): Promise<void> {
    const handler = this.handlers.get(job.kind);
    const ctrl = new AbortController();
    this.controllers.set(job.id, ctrl);
    const payload = (job.payload && typeof job.payload === "object" ? job.payload : {}) as Record<string, unknown>;
    let scratch = "";
    try {
      scratch = this.media.scratchDir(job.canvas_id, job.id);
      if (!handler) throw new Error(`No handler is registered for "${job.kind}" jobs.`);
      this.jobs.progress(job.id, 5, "Starting");
      const result = await handler({
        job,
        canvasId: job.canvas_id,
        payload,
        signal: ctrl.signal,
        progress: (percent, stage) => this.report(job.id, percent, stage),
        scratchDir: scratch,
        media: this.media,
      });
      const latest = this.jobs.get(job.id);
      if (ctrl.signal.aborted || latest?.cancel_requested) {
        this.jobs.cancel(job.id);
      } else {
        this.jobs.succeed(job.id, result ?? null);
      }
    } catch (err) {
      const latest = this.jobs.get(job.id);
      if (ctrl.signal.aborted || latest?.cancel_requested) {
        this.jobs.cancel(job.id);
      } else {
        const message = err instanceof Error ? err.message : String(err);
        this.jobs.fail(job.id, message);
      }
    } finally {
      this.controllers.delete(job.id);
      this.lastProgressAt.delete(job.id);
      this.media.removeScratch(job.canvas_id, job.id);
    }
  }

  /** Throttled progress write: rendering loops can report per frame. */
  private report(jobId: string, percent: number, stage?: string): void {
    const now = Date.now();
    const last = this.lastProgressAt.get(jobId) ?? 0;
    if (now - last < 400 && percent < 100) return;
    this.lastProgressAt.set(jobId, now);
    this.jobs.progress(jobId, percent, stage);
  }
}
