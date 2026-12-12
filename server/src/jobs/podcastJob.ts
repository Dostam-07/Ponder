import fs from "node:fs";
import path from "node:path";
import { PodcastScript } from "@canvas-learn/shared";
import type { ModelRouter } from "../llm/router.js";
import type { NodeRepo } from "../db/repos.js";
import type { CourseRepo } from "../db/courseRepos.js";
import type { MediaAsset, MediaRepo } from "../db/jobRepos.js";
import { ContentLanguage, DEFAULT_CONTENT_LANGUAGE, languageDirective } from "@canvas-learn/shared";
import type { MediaStore } from "../media/store.js";
import type { JobRunner } from "./runner.js";
import { defaultTts, type TtsProvider } from "../media/tts.js";
import { PODCAST_SYSTEM, groundTurns, podcastPromptFor } from "../pipeline/podcastScript.js";
import { assemblePodcast, type PodcastAssemblyOptions, type PodcastAssemblyResult } from "../media/podcast.js";
import { resolveMediaSource } from "./mediaSource.js";

export const PODCAST_GENERATE_KIND = "podcast_generate";

export interface PodcastJobDeps {
  router: ModelRouter;
  nodes: NodeRepo;
  courses: CourseRepo;
  media: MediaRepo;
  store: MediaStore;
  /** Test/alternate voice engine. Defaults to the local system voice. */
  tts?: TtsProvider;
  /** Test/alternate assembly step. Defaults to ffmpeg. */
  assemble?: (opts: PodcastAssemblyOptions) => Promise<PodcastAssemblyResult>;
}

/**
 * Two-speaker episode from one answer or lesson.
 *
 * Both voices come from the local engine. When only one voice is installed the
 * episode still renders and the asset records `single_voice: true`, so the UI can
 * say so instead of pretending two people spoke.
 */
export function registerPodcastJob(jobs: JobRunner, deps: PodcastJobDeps): void {
  jobs.register(PODCAST_GENERATE_KIND, async (ctx) => {
    const focus = typeof ctx.payload.focus === "string" ? ctx.payload.focus.slice(0, 200) : undefined;
    const language = ContentLanguage.safeParse(ctx.payload.language).success
      ? (ctx.payload.language as ContentLanguage)
      : DEFAULT_CONTENT_LANGUAGE;
    const source = resolveMediaSource(deps, ctx.canvasId, ctx.payload);

    ctx.progress(5, "Writing the episode");
    const raw = await deps.router.generateJsonWithRetry("quality", {
      system: PODCAST_SYSTEM,
      prompt: (() => { const p = podcastPromptFor({ title: source.title, question: source.question, answer: source.answer, focus }); return p + `\n\n${languageDirective(language)}`; })(),
      temperature: 0.6,
      maxTokens: 1600,
      abort: ctx.signal,
    });
    const parsed = PodcastScript.safeParse(raw);
    if (!parsed.success) throw new Error("The model's script didn't match the expected shape — try again");
    const script = groundTurns(parsed.data, source.answer);

    ctx.progress(10, "Choosing the voices");
    const tts = deps.tts ?? (await defaultTts());
    const installed = await tts.listVoices().catch((): string[] => []);
    const fromEnv = (process.env.CANVAS_PODCAST_VOICES ?? "")
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
    const hostVoice = fromEnv[0] ?? installed[0];
    const guestVoice = fromEnv[1] ?? installed[1] ?? hostVoice;
    const singleVoice = !guestVoice || guestVoice === hostVoice;

    const turns = [];
    for (let i = 0; i < script.turns.length; i++) {
      if (ctx.signal.aborted) throw new Error("Cancelled");
      const turn = script.turns[i]!;
      const audioPath = path.join(ctx.scratchDir, `turn-${i}.wav`);
      await tts.synthesize(turn.text, audioPath, { voice: turn.speaker === "host" ? hostVoice : guestVoice, rate: 1 });
      turns.push({
        speaker: turn.speaker,
        text: turn.text,
        chapter: turn.chapter,
        sourceQuote: turn.source_quote ?? "",
        audioPath,
      });
      ctx.progress(10 + Math.round(((i + 1) / script.turns.length) * 45), `Voicing turn ${i + 1} of ${script.turns.length}`);
    }

    const outAudio = path.join(ctx.scratchDir, "episode.mp3");
    const outVtt = path.join(ctx.scratchDir, "transcript.vtt");
    const assemble = deps.assemble ?? assemblePodcast;
    const result = await assemble({
      turns,
      cwd: ctx.scratchDir,
      outAudio,
      outVtt,
      signal: ctx.signal,
      onProgress: (percent, stage) => ctx.progress(55 + Math.round(percent * 0.4), stage ?? "Assembling the episode"),
    });
    if (ctx.signal.aborted) throw new Error("Cancelled");

    ctx.progress(96, "Saving the episode");
    const assetId = crypto.randomUUID();
    const audioFile = deps.store.write(ctx.canvasId, assetId, "mp3", fs.readFileSync(result.audioPath));
    const transcriptFile = deps.store.write(
      ctx.canvasId,
      `${assetId}-transcript`,
      "vtt",
      fs.existsSync(result.vttPath) ? fs.readFileSync(result.vttPath) : "",
    );

    const asset: MediaAsset = {
      id: assetId,
      canvas_id: ctx.canvasId,
      kind: "podcast",
      title: script.title.slice(0, 100),
      mime: "audio/mpeg",
      bytes: audioFile.bytes,
      duration_ms: result.durationMs,
      path: audioFile.relPath,
      meta: {
        source_node_id: source.sourceNodeId,
        lesson_id: source.lessonId,
        course_id: source.courseId,
        source_question: source.question,
        chapters: result.chapters,
        transcript: result.transcript,
        caption_path: transcriptFile.relPath,
        voices: { host: hostVoice ?? null, guest: guestVoice ?? null },
        single_voice: singleVoice,
        script_title: script.title,
      },
      created_at: Date.now(),
    };
    deps.media.insert(asset);
    return { asset_id: assetId, duration_ms: asset.duration_ms, chapters: result.chapters.length, turns: result.transcript.length };
  });
}
