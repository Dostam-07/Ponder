import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface TtsOptions {
  /** Installed voice name; the provider falls back to its default when absent. */
  voice?: string;
  /** 0.8 (slower) .. 1.4 (faster). */
  rate?: number;
}

export interface TtsProvider {
  readonly name: string;
  available(): Promise<boolean>;
  listVoices(): Promise<string[]>;
  /** Write a WAV file at outPath. */
  synthesize(text: string, outPath: string, opts?: TtsOptions): Promise<void>;
}

function runPowerShell(script: string, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
      { cwd, windowsHide: true },
    );
    let stderr = "";
    let stdout = "";
    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d.toString()).slice(-4000);
    });
    child.on("error", (err) => reject(new Error(`PowerShell unavailable: ${err.message}`)));
    child.on("close", (code) => (code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `TTS exited with ${code}`))));
  });
}

/**
 * Windows built-in speech synthesis (System.Speech).
 *
 * Chosen as the default local narrator because it needs no model download, no
 * account and no licence key. The interface is shared with future Piper/Kokoro
 * adapters; the job handler only talks to TtsProvider.
 */
export class SapiTts implements TtsProvider {
  readonly name = "sapi";

  async available(): Promise<boolean> {
    return process.platform === "win32";
  }

  async listVoices(): Promise<string[]> {
    if (process.platform !== "win32") return [];
    const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? process.cwd(), "ponder-voices-"));
    const script = path.join(dir, "voices.ps1");
    fs.writeFileSync(
      script,
      [
        "Add-Type -AssemblyName System.Speech",
        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
        "$s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name }",
        "$s.Dispose()",
      ].join("\n"),
      "utf8",
    );
    try {
      const out = await runPowerShell(script, dir);
      return out
        .split(/\r?\n/)
        .map((v) => v.trim())
        .filter(Boolean);
    } catch {
      return [];
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  async synthesize(text: string, outPath: string, opts: TtsOptions = {}): Promise<void> {
    if (process.platform !== "win32") {
      throw new Error("No local text-to-speech engine is available on this platform yet.");
    }
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) throw new Error("Nothing to narrate");
    const dir = path.dirname(outPath);
    const base = path.basename(outPath);
    // Relative file names + cwd avoid every Windows path-escaping pitfall.
    fs.writeFileSync(path.join(dir, "narration.txt"), clean, "utf8");
    const rate = Math.max(-6, Math.min(6, Math.round(((opts.rate ?? 1) - 1) * 10)));
    const voiceLine = opts.voice
      ? `try { $s.SelectVoice($env:PONDER_VOICE) } catch { }`
      : "";
    const script = [
      "Add-Type -AssemblyName System.Speech",
      "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer",
      voiceLine,
      `$s.Rate = ${rate}`,
      `$s.SetOutputToWaveFile("${base}")`,
      '$s.Speak([System.IO.File]::ReadAllText("narration.txt", [System.Text.Encoding]::UTF8))',
      "$s.Dispose()",
    ]
      .filter(Boolean)
      .join("\n");
    const scriptPath = path.join(dir, "speak.ps1");
    fs.writeFileSync(scriptPath, script, "utf8");
    const prev = process.env.PONDER_VOICE;
    if (opts.voice) process.env.PONDER_VOICE = opts.voice;
    try {
      await runPowerShell("speak.ps1", dir);
    } finally {
      if (prev === undefined) delete process.env.PONDER_VOICE;
      else process.env.PONDER_VOICE = prev;
      fs.rmSync(scriptPath, { force: true });
      fs.rmSync(path.join(dir, "narration.txt"), { force: true });
    }
    if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 100) {
      throw new Error("The voice engine produced no audio");
    }
  }
}

/** Try a local engine without assuming it exists. */
export async function defaultTts(): Promise<TtsProvider> {
  const sapi = new SapiTts();
  if (await sapi.available()) return sapi;
  throw new Error(
    "Local narration needs a speech engine. On Windows the built-in voices are used automatically; on other systems install piper or espeak-ng.",
  );
}
