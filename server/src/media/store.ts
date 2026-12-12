import fs from "node:fs";
import path from "node:path";

/**
 * Filesystem layout for generated learning media.
 *
 *   <root>/<canvasId>/<assetId>.<ext>
 *   <root>/<canvasId>/<jobId>/            (scratch while a job runs)
 *
 * Every path handed to this class is built internally from a canvas id and an
 * asset id — nothing user-supplied is ever joined into a path. `abs()` still
 * verifies the resolved path stays under the root as defence in depth.
 */
export class MediaStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
    fs.mkdirSync(this.root, { recursive: true });
  }

  get rootPath(): string {
    return this.root;
  }

  private safeId(id: string): string {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new Error("Invalid media identifier");
    return id;
  }

  /** Resolve a stored relative path, refusing anything outside the root. */
  abs(relPath: string): string {
    const resolved = path.resolve(this.root, relPath);
    const prefix = this.root.endsWith(path.sep) ? this.root : this.root + path.sep;
    if (!resolved.startsWith(prefix)) throw new Error("Media path escapes the store");
    return resolved;
  }

  canvasDir(canvasId: string): string {
    const dir = path.join(this.root, this.safeId(canvasId));
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** Write bytes for one asset and return the relative path + size. */
  write(canvasId: string, assetId: string, ext: string, data: Buffer | string): { relPath: string; bytes: number } {
    const safeExt = ext.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "bin";
    const relPath = path.join(this.safeId(canvasId), `${this.safeId(assetId)}.${safeExt}`);
    const abs = this.abs(relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, data);
    return { relPath, bytes: fs.statSync(abs).size };
  }

  /** Scratch directory for a running job (always removed when the job ends). */
  scratchDir(canvasId: string, jobId: string): string {
    const dir = path.join(this.canvasDir(canvasId), `job-${this.safeId(jobId)}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  removeScratch(canvasId: string, jobId: string): void {
    const dir = path.join(this.root, this.safeId(canvasId), `job-${this.safeId(jobId)}`);
    fs.rmSync(dir, { recursive: true, force: true });
  }

  rename(fromRel: string, toRel: string): void {
    const from = this.abs(fromRel);
    const to = this.abs(toRel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.renameSync(from, to);
  }

  size(relPath: string): number {
    try {
      return fs.statSync(this.abs(relPath)).size;
    } catch {
      return 0;
    }
  }

  exists(relPath: string): boolean {
    try {
      return fs.statSync(this.abs(relPath)).isFile();
    } catch {
      return false;
    }
  }

  read(relPath: string): Buffer {
    return fs.readFileSync(this.abs(relPath));
  }

  remove(relPath: string): void {
    try {
      fs.rmSync(this.abs(relPath), { force: true });
    } catch {
      // best-effort cleanup
    }
  }

  /** Delete every generated file for a workspace (called when it is deleted). */
  removeCanvas(canvasId: string): void {
    try {
      fs.rmSync(path.join(this.root, this.safeId(canvasId)), { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  }

  /** Boot sweep: drop scratch dirs left by a process that died mid-job. */
  sweepScratch(): number {
    let removed = 0;
    for (const canvas of fs.readdirSync(this.root, { withFileTypes: true })) {
      if (!canvas.isDirectory()) continue;
      const dir = path.join(this.root, canvas.name);
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith("job-")) {
          fs.rmSync(path.join(dir, entry.name), { recursive: true, force: true });
          removed++;
        }
      }
    }
    return removed;
  }

  usageBytes(canvasId?: string): number {
    const walk = (dir: string): number => {
      let total = 0;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name);
        if (entry.isDirectory()) total += walk(p);
        else total += fs.statSync(p).size;
      }
      return total;
    };
    if (canvasId) {
      const dir = path.join(this.root, this.safeId(canvasId));
      return fs.existsSync(dir) ? walk(dir) : 0;
    }
    return walk(this.root);
  }
}
