import { spawn } from "node:child_process";

/** Locate the ffmpeg binary (env override wins). */
export function ffmpegBin(): string {
  return process.env.FFMPEG_PATH?.trim() || "ffmpeg";
}

export function ffprobeBin(): string {
  return process.env.FFPROBE_PATH?.trim() || "ffprobe";
}

export interface RunOptions {
  cwd?: string;
  signal?: AbortSignal;
}

/**
 * Run ffmpeg/ffprobe, resolve on exit 0, reject with a readable message plus the
 * tail of stderr otherwise. Aborting kills the child and rejects immediately.
 */
export function runFfmpeg(bin: string, args: string[], opts: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new Error("Cancelled"));
    const child = spawn(bin, args, { cwd: opts.cwd, windowsHide: true });
    let stderr = "";
    let stdout = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      opts.signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const onAbort = () => {
      child.kill();
      finish(() => reject(new Error("Cancelled")));
    };
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.on("data", (d: Buffer) => {
      stdout = (stdout + d.toString()).slice(-20_000);
    });
    child.stderr?.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-8_000);
    });
    child.on("error", (err) => {
      finish(() => reject(new Error(`Could not run ${bin}: ${err.message}`)));
    });
    child.on("close", (code) => {
      if (code === 0) finish(() => resolve(stdout));
      else finish(() => reject(new Error(`${bin} exited with code ${code}: ${stderr.trim().split("\n").slice(-4).join(" | ")}`)));
    });
  });
}

/** Duration of a media file in milliseconds (0 when it cannot be probed). */
export async function probeDurationMs(file: string): Promise<number> {
  try {
    const out = await runFfmpeg(
      ffprobeBin(),
      ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file],
      { cwd: undefined },
    );
    const seconds = Number(out.trim());
    return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
  } catch {
    return 0;
  }
}
