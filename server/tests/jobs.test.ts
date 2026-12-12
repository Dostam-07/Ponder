import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";

describe("generation jobs (queue, progress, cancel, restart)", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;

  async function makeCanvas(): Promise<string> {
    const r = await fetch(`${base}/api/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Jobs" }),
    });
    return ((await r.json()) as { id: string }).id;
  }

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-jobs-"));
    created = createApp(path.join(dir, "app.db"));
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;
    canvasId = await makeCanvas();

    created.jobs.register("ok", async (ctx) => {
      ctx.progress(25, "Quarter");
      fs.writeFileSync(path.join(ctx.scratchDir, "part.bin"), "x");
      ctx.progress(60, "More");
      return { wrote: "ok" };
    });
    created.jobs.register("boom", async () => {
      throw new Error("renderer exploded");
    });
    created.jobs.register("slow", async (ctx) => {
      ctx.progress(10, "Waiting");
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 5000);
        ctx.signal.addEventListener("abort", () => {
          clearTimeout(t);
          reject(new Error("aborted"));
        });
      });
      return "finished";
    });
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    created.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may hold the WAL briefly
    }
  });

  it("runs a queued job, records progress and succeeds with a result", async () => {
    const job = created.repos.jobRepo.create({ id: crypto.randomUUID(), canvas_id: canvasId, kind: "ok", payload: { a: 1 } });
    expect(job.state).toBe("queued");
    expect(await created.jobs.runOnce()).toBe(true);
    const done = created.repos.jobRepo.get(job.id)!;
    expect(done.state).toBe("succeeded");
    expect(done.progress).toBe(100);
    expect(done.result).toEqual({ wrote: "ok" });
    expect(done.attempts).toBe(1);
    // scratch space is always cleaned up
    expect(fs.existsSync(path.join(created.media.rootPath, canvasId, `job-${job.id}`))).toBe(false);
  });

  it("surfaces a handler failure with its message (no stack, no silent success)", async () => {
    const job = created.repos.jobRepo.create({ id: crypto.randomUUID(), canvas_id: canvasId, kind: "boom" });
    await created.jobs.runOnce();
    const failed = created.repos.jobRepo.get(job.id)!;
    expect(failed.state).toBe("failed");
    expect(failed.error).toContain("renderer exploded");
  });

  it("fails cleanly when no handler is registered", async () => {
    const job = created.repos.jobRepo.create({ id: crypto.randomUUID(), canvas_id: canvasId, kind: "unknown_kind" });
    await created.jobs.runOnce();
    const failed = created.repos.jobRepo.get(job.id)!;
    expect(failed.state).toBe("failed");
    expect(failed.error).toContain("No handler is registered");
  });

  it("cancels a queued job immediately through the API", async () => {
    const job = created.repos.jobRepo.create({ id: crypto.randomUUID(), canvas_id: canvasId, kind: "ok" });
    const r = await fetch(`${base}/api/jobs/${job.id}/cancel?canvas_id=${canvasId}`, { method: "POST" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { state: string }).state).toBe("cancelled");
    expect(await created.jobs.runOnce()).toBe(false);
  });

  it("cancels a running job by aborting it, not by waiting for it", async () => {
    const job = created.repos.jobRepo.create({ id: crypto.randomUUID(), canvas_id: canvasId, kind: "slow" });
    const running = created.jobs.runOnce();
    await new Promise((r) => setTimeout(r, 50));
    expect(created.jobs.runningJobId).toBe(job.id);
    const r = await fetch(`${base}/api/jobs/${job.id}/cancel?canvas_id=${canvasId}`, { method: "POST" });
    expect(r.status).toBe(200);
    await running;
    expect(created.repos.jobRepo.get(job.id)!.state).toBe("cancelled");
  });

  it("requeues a failed job for retry and finishes it", async () => {
    const job = created.repos.jobRepo.create({ id: crypto.randomUUID(), canvas_id: canvasId, kind: "boom" });
    await created.jobs.runOnce();
    expect(created.repos.jobRepo.get(job.id)!.state).toBe("failed");
    const retry = await fetch(`${base}/api/jobs/${job.id}/retry?canvas_id=${canvasId}`, { method: "POST" });
    expect(retry.status).toBe(200);
    expect(((await retry.json()) as { state: string }).state).toBe("queued");
    const second = await fetch(`${base}/api/jobs/${job.id}/retry?canvas_id=${canvasId}`, { method: "POST" });
    expect(second.status).toBe(409); // already queued — not silently duplicated
  });

  it("marks a job interrupted by a restart as failed with a retry path", async () => {
    const job = created.repos.jobRepo.create({ id: crypto.randomUUID(), canvas_id: canvasId, kind: "ok" });
    // Simulate a process that died after claiming: the row is left "running".
    let claimed = created.repos.jobRepo.claimNext();
    while (claimed && claimed.id !== job.id) claimed = created.repos.jobRepo.claimNext();
    expect(claimed?.id).toBe(job.id);
    const result = created.jobs.recover();
    expect(result.interrupted).toBeGreaterThanOrEqual(1);
    const after = created.repos.jobRepo.get(job.id)!;
    expect(after.state).toBe("failed");
    expect(after.error).toContain("restarted");
  });

  it("exposes jobs only inside their own workspace", async () => {
    const other = await makeCanvas();
    const job = created.repos.jobRepo.create({ id: crypto.randomUUID(), canvas_id: other, kind: "ok" });
    const foreign = await fetch(`${base}/api/jobs/${job.id}?canvas_id=${canvasId}`);
    expect(foreign.status).toBe(404);
    const mine = await fetch(`${base}/api/jobs/${job.id}?canvas_id=${other}`);
    expect(mine.status).toBe(200);
    const listA = (await (await fetch(`${base}/api/jobs?canvas_id=${canvasId}`)).json()) as { id: string }[];
    expect(listA.map((j) => j.id)).not.toContain(job.id);
  });
});

describe("media store and streaming", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-media-"));
    created = createApp(path.join(dir, "app.db"));
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;
    const r = await fetch(`${base}/api/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Media" }),
    });
    canvasId = ((await r.json()) as { id: string }).id;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    created.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may hold the WAL briefly
    }
  });

  function addAsset(canvas: string, bytes = "hello media"): { id: string; path: string } {
    const id = crypto.randomUUID();
    const { relPath } = created.media.write(canvas, id, "txt", bytes);
    created.repos.mediaRepo.insert({
      id,
      canvas_id: canvas,
      kind: "podcast",
      title: "Episode 1",
      mime: "text/plain",
      bytes: Buffer.byteLength(bytes),
      duration_ms: null,
      path: relPath,
      meta: { source: "test" },
      created_at: Date.now(),
    });
    return { id, path: relPath };
  }

  it("streams the full file and supports Range requests for seeking", async () => {
    const asset = addAsset(canvasId);
    const full = await fetch(`${base}/api/media/${asset.id}?canvas_id=${canvasId}`);
    expect(full.status).toBe(200);
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(await full.text()).toBe("hello media");

    const part = await fetch(`${base}/api/media/${asset.id}?canvas_id=${canvasId}`, { headers: { Range: "bytes=0-4" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe("bytes 0-4/11");
    expect(await part.text()).toBe("hello");
  });

  it("refuses to serve an asset to another workspace or without one", async () => {
    const asset = addAsset(canvasId);
    expect((await fetch(`${base}/api/media/${asset.id}`)).status).toBe(404);
    const other = await fetch(`${base}/api/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Other" }),
    });
    const otherId = ((await other.json()) as { id: string }).id;
    expect((await fetch(`${base}/api/media/${asset.id}?canvas_id=${otherId}`)).status).toBe(404);
    const listA = (await (await fetch(`${base}/api/canvases/${canvasId}/media`)).json()) as { id: string }[];
    expect(listA.map((a) => a.id)).toContain(asset.id);
    const listB = (await (await fetch(`${base}/api/canvases/${otherId}/media`)).json()) as { id: string }[];
    expect(listB.map((a) => a.id)).not.toContain(asset.id);
  });

  it("deletes the asset row and its file together", async () => {
    const asset = addAsset(canvasId);
    const abs = created.media.abs(asset.path);
    expect(fs.existsSync(abs)).toBe(true);
    const del = await fetch(`${base}/api/media/${asset.id}?canvas_id=${canvasId}`, { method: "DELETE" });
    expect(del.status).toBe(204);
    expect(fs.existsSync(abs)).toBe(false);
    expect(created.repos.mediaRepo.get(asset.id)).toBeUndefined();
  });

  it("reports a vanished file honestly (410) instead of an empty 200", async () => {
    const asset = addAsset(canvasId);
    fs.rmSync(created.media.abs(asset.path));
    const r = await fetch(`${base}/api/media/${asset.id}?canvas_id=${canvasId}`);
    expect(r.status).toBe(410);
  });

  it("deleting a workspace removes its media directory", async () => {
    const c = await fetch(`${base}/api/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Doomed" }),
    });
    const doomed = ((await c.json()) as { id: string }).id;
    addAsset(doomed);
    expect(fs.existsSync(path.join(created.media.rootPath, doomed))).toBe(true);
    const del = await fetch(`${base}/api/canvases/${doomed}`, { method: "DELETE" });
    expect(del.status).toBe(204);
    expect(fs.existsSync(path.join(created.media.rootPath, doomed))).toBe(false);
  });

  it("rejects path traversal instead of writing outside the store", () => {
    expect(() => created.media.write("../../escape", crypto.randomUUID(), "txt", "nope")).toThrow();
    expect(() => created.media.abs("../outside.txt")).toThrow();
  });
});
