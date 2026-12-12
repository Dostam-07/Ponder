import fs from "node:fs";
import path from "node:path";
import { VideoScript, type Citation } from "@canvas-learn/shared";
import type { ModelRouter } from "../llm/router.js";
import type { NodeRepo } from "../db/repos.js";
import type { CourseRepo } from "../db/courseRepos.js";
import type { MediaAsset, MediaRepo } from "../db/jobRepos.js";
import { ContentLanguage, DEFAULT_CONTENT_LANGUAGE, languageDirective } from "@canvas-learn/shared";
import type { MediaStore } from "../media/store.js";
import type { JobRunner } from "./runner.js";
import { renderExplainer, type ExplainerSceneInput, type ExplainerResult } from "../media/explainer.js";
import { defaultTts, type TtsProvider } from "../media/tts.js";
import { VIDEO_SCRIPT_SYSTEM, groundScenes, videoScriptPromptFor } from "../pipeline/videoScript.js";
import { resolveMediaSource } from "./mediaSource.js";
import { citationForQuote } from "../pipeline/citations.js";

export const VIDEO_EXPLAIN_KIND = "video_explain";

export interface VideoJobDeps {
  router: ModelRouter;
  nodes: NodeRepo;
  courses: CourseRepo;
  media: MediaRepo;
  store: MediaStore;
  /** Test/alternate narration engines. Defaults to the local system voice. */
  tts?: TtsProvider;
  /** Test/alternate renderer. Defaults to the ffmpeg slide renderer. */
  render?: (opts: Parameters<typeof renderExplainer>[0]) => Promise<ExplainerResult>;
}

/** Narration must be speakable: no markup, no bracket markers, no emoji runs. */
function speakable(text: string): string {
  return text
    .replace(/\[\[|\]\]/g, "")
    .replace(/[*_`#>]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Turn ONE completed answer or ONE ready lesson into a narrated explainer.
 *
 * The script must quote its source; every chapter carries that quote so the
 * player can open a grounded question about that exact moment without leaving
 * the workspace.
 */
export function registerVideoExplainJob(jobs: JobRunner, deps: VideoJobDeps): void {
  jobs.register(VIDEO_EXPLAIN_KIND, async (ctx) => {
    const focus = typeof ctx.payload.focus === "string" ? ctx.payload.focus.slice(0, 200) : undefined;
    const language = ContentLanguage.safeParse(ctx.payload.language).success
      ? (ctx.payload.language as ContentLanguage)
      : DEFAULT_CONTENT_LANGUAGE;
    const source = resolveMediaSource(deps, ctx.canvasId, ctx.payload);

    ctx.progress(6, "Writing the script");
    const raw = await deps.router.generateJsonWithRetry("quality", {
      system: VIDEO_SCRIPT_SYSTEM,
      prompt:
        videoScriptPromptFor({ title: source.title, question: source.question, answer: source.answer, focus }) +
        `\n\n${languageDirective(language)}`,
      temperature: 0.5,
      maxTokens: 1100,
      abort: ctx.signal,
    });
    const parsed = VideoScript.safeParse(raw);
    if (!parsed.success) {
      throw new Error("The model's script didn't match the expected shape — try again");
    }
    const script = groundScenes(parsed.data, source.answer);

    // A lesson video inherits the lesson's citations: each scene's quote is
    // matched back to the passage that lesson block was written from.
    let lessonCitations: { quote: string; citation: Citation }[] = [];
    if (source.lessonId) {
      const content = deps.courses.getLesson(ctx.canvasId, source.lessonId)?.content;
      if (content) {
        lessonCitations = content.citations.flatMap(({ block_index, citation }) => {
          const block = content.blocks[block_index];
          if (!block) return [];
          const quote = block.type === "source" ? block.quote : block.type === "check" ? "" : block.text;
          return quote ? [{ quote, citation }] : [];
        });
      }
    }

    ctx.progress(12, "Preparing the narrator");
    const tts = deps.tts ?? (await defaultTts());
    const voices: string[] = await tts.listVoices().catch((): string[] => []);
    const preferred = process.env.CANVAS_TTS_VOICE?.trim();
    const voice = preferred && voices.includes(preferred) ? preferred : voices[0];

    const sceneInputs: ExplainerSceneInput[] = [];
    for (let i = 0; i < script.scenes.length; i++) {
      if (ctx.signal.aborted) throw new Error("Cancelled");
      const scene = script.scenes[i]!;
      const narration = speakable(scene.narration);
      if (!narration) throw new Error(`Scene ${i + 1} has no narration`);
      const audioPath = path.join(ctx.scratchDir, `narration-${i}.wav`);
      await tts.synthesize(narration, audioPath, { voice, rate: 1 });
      sceneInputs.push({
        title: scene.title,
        bullets: scene.bullets,
        narration,
        sourceQuote: scene.source_quote,
        audioPath,
        check: scene.check,
      });
      ctx.progress(12 + Math.round(((i + 1) / script.scenes.length) * 33), `Voicing scene ${i + 1} of ${script.scenes.length}`);
    }

    const videoPath = path.join(ctx.scratchDir, "explainer.mp4");
    const vttPath = path.join(ctx.scratchDir, "captions.vtt");
    const render = deps.render ?? renderExplainer;
    const rendered = await render({
      scenes: sceneInputs,
      cwd: ctx.scratchDir,
      outVideo: videoPath,
      outVtt: vttPath,
      signal: ctx.signal,
      onProgress: (percent, stage) => ctx.progress(45 + Math.round(percent * 0.5), stage ?? "Rendering"),
    });
    if (ctx.signal.aborted) throw new Error("Cancelled");

    ctx.progress(96, "Saving the video");
    const assetId = crypto.randomUUID();
    const videoFile = deps.store.write(ctx.canvasId, assetId, "mp4", fs.readFileSync(rendered.videoPath));
    const captionFile = deps.store.write(
      ctx.canvasId,
      `${assetId}-captions`,
      "vtt",
      fs.existsSync(rendered.vttPath) ? fs.readFileSync(rendered.vttPath) : "",
    );

    const asset: MediaAsset = {
      id: assetId,
      canvas_id: ctx.canvasId,
      kind: "video",
      title: script.title.slice(0, 100),
      mime: "video/mp4",
      bytes: videoFile.bytes,
      duration_ms: rendered.durationMs,
      path: videoFile.relPath,
      meta: {
        source_node_id: source.sourceNodeId,
        lesson_id: source.lessonId,
        course_id: source.courseId,
        source_question: source.question,
        chapters: rendered.chapters.map((chapter, i) => {
          const cited = citationForQuote(chapter.source_quote, lessonCitations);
          return {
            ...chapter,
            citations: cited ? [cited] : [],
            ...(sceneInputs[i]?.check ? { check: sceneInputs[i]!.check } : {}),
          };
        }),
        caption_path: captionFile.relPath,
        width: 1280,
        height: 720,
        voice: voice ?? null,
        script_title: script.title,
      },
      created_at: Date.now(),
    };
    deps.media.insert(asset);
    return {
      asset_id: assetId,
      duration_ms: asset.duration_ms,
      chapters: rendered.chapters.length,
      checkpoints: sceneInputs.filter((s) => s.check).length,
    };
  });
}
