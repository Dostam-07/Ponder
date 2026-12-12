import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { readTranscript } from "./transcript.js";

/**
 * Local speech-to-text.
 *
 * We shell out to an installed Whisper CLI instead of bundling a model: no
 * account, no upload, no licence key. Both the Python CLI (`whisper`) and
 * whisper.cpp (`whisper-cli`) are supported. When neither is installed the job
 * fails with install instructions rather than pretending a recording was read.
 */

/** One timed piece of a transcript, in milliseconds. */
export interface AsrSegment {
  text: string;
  start_ms: number;
  end_ms: number;
}

export interface AsrResult {
  text: string;
  provider: string;
  /** Character range → start time, so citations can say "12:34". */
  time_map: { start: number; end: number; at_ms: number }[];
}

export interface AsrProvider {
  readonly name: string;
  available(): Promise<boolean>;
  transcribe(audioPath: string, outDir: string): Promise<AsrResult>;
}

const INSTALL_HINT =
  "No local Whisper found. Install openai-whisper (`pip install openai-whisper`) or whisper.cpp, or set CANVAS_WHISPER_BIN to its executable. Nothing is uploaded anywhere.";

function which(bin: string): Promise<boolean> {
  return new Promise((resolve) => {
    // `--help` is enough to prove the binary runs; some CLIs exit non-zero for it.
    const child = spawn(bin, ["--help"], { windowsHide: true });
    const timer = setTimeout(() => {
      child.kill();
      resolve(false);
    }, 4000);
    child.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

function baseName(p: string): string {
  return p.replace(/\\/g, "/").split("/").pop()?.toLowerCase() ?? "";
}

/** Convert an SRT cue list into readable paragraphs (no timestamps in the text). */
export function srtToText(srt: string): string {
  const cues = srt
    .replace(/\r/g, "")
    .split(/\n{2,}/)
    .map((block) =>
      block
        .split("\n")
        .filter((line) => line.trim() && !/^\d+$/.test(line.trim()) && !/-->/.test(line))
        .join(" ")
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
  const paragraphs: string[] = [];
  for (let i = 0; i < cues.length; i += 8) paragraphs.push(cues.slice(i, i + 8).join(" "));
  return paragraphs.join("\n\n").trim();
}

function readText(dir: string, stem: string): string | null {
  for (const ext of [".txt", ".srt", ".json"]) {
    const file = path.join(dir, stem + ext);
    if (!fs.existsSync(file)) continue;
    const raw = fs.readFileSync(file, "utf8");
    if (ext === ".srt") {
      const text = srtToText(raw);
      if (text) return text;
    } else if (ext === ".txt") {
      const text = raw.trim();
      if (text) return text;
    } else {
      try {
        const parsed = JSON.parse(raw) as { text?: string };
        if (parsed.text?.trim()) return parsed.text.trim();
      } catch {
        // ignore a malformed json sidecar
      }
    }
  }
  return null;
}

export class LocalWhisperAsr implements AsrProvider {
  readonly name = "whisper-cli";
  private bin: string | null = null;
  private mode: "python" | "cpp" = "python";
  private model: string;

  constructor() {
    this.model = process.env.CANVAS_WHISPER_MODEL?.trim() || "";
  }

  async available(): Promise<boolean> {
    if (this.bin) return true;
    const candidates = process.env.CANVAS_WHISPER_BIN?.trim()
      ? [process.env.CANVAS_WHISPER_BIN.trim()]
      : ["whisper", "whisper-cli", "whisper-cpp"];
    for (const candidate of candidates) {
      if (!(await which(candidate))) continue;
      this.bin = candidate;
      this.mode = /whisper-cli|whisper-cpp|(^|[\\/])main(\.exe)?$/i.test(baseName(candidate)) ? "cpp" : "python";
      return true;
    }
    return false;
  }

  async transcribe(audioPath: string, outDir: string): Promise<AsrResult> {
    if (!(await this.available()) || !this.bin) throw new Error(INSTALL_HINT);
    const lang = process.env.CANVAS_WHISPER_LANG?.trim() || "en";
    const stem = path.basename(audioPath, path.extname(audioPath));
    const args =
      this.mode === "cpp"
        ? [
            ...(this.model ? ["-m", this.model] : []),
            "-l",
            lang,
            "-osrt",
            "-otxt",
            "-of",
            path.join(outDir, stem),
            audioPath,
          ]
        : [
            audioPath,
            "--model",
            this.model || "base",
            "--language",
            lang,
            "--output_format",
            "all",
            "--output_dir",
            outDir,
            "--verbose",
            "False",
          ];

    await new Promise<void>((resolve, reject) => {
      const child = spawn(this.bin!, args, { cwd: outDir, windowsHide: true });
      let stderr = "";
      child.stderr.on("data", (d: Buffer) => {
        stderr = (stderr + d.toString()).slice(-4000);
      });
      child.on("error", (err) => reject(new Error(`Could not start ${this.bin}: ${err.message}`)));
      child.on("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`${this.bin} exited with ${code}: ${stderr.trim().split("\n").slice(-3).join(" | ")}`)),
      );
    });

    const transcript = readTranscript(outDir, stem);
    if (!transcript) throw new Error("Whisper finished but produced no transcript — try a clearer recording or a larger model");
    return {
      text: transcript.text,
      time_map: transcript.time_map,
      provider: `${this.name}${this.model ? ` (${this.model})` : ""}`,
    };
  }
}

let shared: LocalWhisperAsr | null = null;
export function defaultAsr(): LocalWhisperAsr {
  if (!shared) shared = new LocalWhisperAsr();
  return shared;
}

export { INSTALL_HINT };
