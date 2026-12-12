import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { LessonContent, SourceMaterial } from "@canvas-learn/shared";
import { createApp } from "../src/app.js";
import { readZip } from "../src/ingest/zip.js";

const SOURCE_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("portable course package", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasA: string;
  let canvasB: string;
  let courseId: string;
  let sourceId: string;
  let zip: Buffer;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-package-"));
    created = createApp(path.join(dir, "app.db"));
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;
    const mk = async () =>
      ((await (await fetch(`${base}/api/canvases`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json()) as { id: string }).id;
    canvasA = await mk();
    canvasB = await mk();

    sourceId = SOURCE_ID;
    const material: SourceMaterial = {
      id: sourceId,
      kind: "text",
      title: "Biology notes",
      content: "Chlorophyll absorbs red and blue light inside the chloroplast.",
      char_count: 58,
      canvas_id: canvasA,
      summary: "",
      key_points: [],
      concepts: ["chlorophyll"],
      pages: [],
      time_map: [],
      indexed_at: null,
      chunk_count: 0,
      created_at: Date.now(),
    };
    created.repos.materialRepo.insert(material);

    const plan = {
      title: "Photosynthesis",
      goal: "Understand how light becomes sugar",
      modules: [
        {
          title: "Light",
          lessons: [
            { title: "Capturing light", objective: "Explain chlorophyll absorption", est_minutes: 3 },
            { title: "Making sugar", objective: "Describe the Calvin cycle", est_minutes: 4 },
          ],
        },
      ],
    };
    const res = await fetch(`${base}/api/canvases/${canvasA}/courses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ plan }),
    });
    const body = (await res.json()) as { course: { id: string; modules: { lessons: { id: string }[] }[] } };
    courseId = body.course.id;
    const lessonId = body.course.modules[0]!.lessons[0]!.id;
    const content = {
      blocks: [
        { type: "heading", text: "Capturing light" },
        { type: "prose", text: "Chlorophyll absorbs red and blue light." },
        {
          type: "source",
          quote: "Chlorophyll absorbs red and blue light inside the chloroplast.",
          label: "Biology notes",
        },
      ],
      citations: [
        {
          block_index: 2,
          citation: {
            material_id: sourceId,
            material_title: "Biology notes",
            chunk_id: null,
            quote: "Chlorophyll absorbs red and blue light inside the chloroplast.",
            start_char: 0,
            end_char: 58,
            page: null,
            at_ms: null,
            label: "passage 1",
          },
        },
      ],
    };
    created.repos.courseRepo.setLesson(canvasA, lessonId, { status: "ready", content: content as unknown as LessonContent });
    created.repos.courseRepo.setStatus(canvasA, courseId, "active");

    const { relPath } = created.media.write(canvasA, "media111", "txt", "captions");
    created.repos.mediaRepo.insert({
      id: "media111",
      canvas_id: canvasA,
      kind: "video",
      title: "Lesson clip",
      mime: "video/mp4",
      bytes: 8,
      duration_ms: 1000,
      path: relPath,
      meta: { course_id: courseId, lesson_id: lessonId },
      created_at: Date.now(),
    });

    const pack = await fetch(`${base}/api/courses/${courseId}/package?canvas_id=${canvasA}`);
    expect(pack.status).toBe(200);
    zip = Buffer.from(await pack.arrayBuffer());
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    created.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows may hold the WAL briefly */
    }
  });

  it("exports a readable zip with manifest, source and media", () => {
    const entries = readZip(zip);
    expect(entries.has("manifest.json")).toBe(true);
    expect(entries.has("media/media111.txt")).toBe(true);
    const manifest = JSON.parse(entries.get("manifest.json")!.toString("utf8")) as {
      format: string;
      course: { title: string; modules: { lessons: { content: { blocks: unknown[] } }[] }[] };
      sources: { id: string }[];
      media: { id: string; meta: { course_id: string } }[];
    };
    expect(manifest.format).toBe("ponder-course-package");
    expect(manifest.course.title).toBe("Photosynthesis");
    expect(manifest.course.modules[0]!.lessons[0]!.content.blocks).toHaveLength(3);
    expect(manifest.sources.map((s) => s.id)).toContain(sourceId);
    expect(manifest.media[0]!.meta.course_id).toBe(courseId);
  });

  it("imports into another workspace, remaps citations and media, and never overwrites", async () => {
    const res = await fetch(`${base}/api/course-packages/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canvas_id: canvasB, filename: "course.zip", content_base64: zip.toString("base64") }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { imported: boolean; course_id: string; lessons: number; sources: number; media: number };
    expect(body.imported).toBe(true);
    expect(body.lessons).toBe(2);
    expect(body.sources).toBe(1);
    expect(body.media).toBe(1);

    const imported = ((await (await fetch(`${base}/api/courses/${body.course_id}?canvas_id=${canvasB}`)).json()) as {
      course: {
      title: string;
      modules: { lessons: { id: string; content: { citations: { citation: { material_id: string } }[] } | null }[] }[];
      };
    }).course;
    expect(imported.title).toBe("Photosynthesis");
    const first = imported.modules[0]!.lessons[0]!;
    const remapped = first.content!.citations[0]!.citation.material_id;
    expect(remapped).not.toBe(sourceId);

    const sources = (await (await fetch(`${base}/api/materials?canvas_id=${canvasB}`)).json()) as { id: string; title: string }[];
    expect(sources.some((s) => s.id === remapped && s.title === "Biology notes")).toBe(true);

    const media = created.repos.mediaRepo.listForCanvas(canvasB);
    expect(media).toHaveLength(1);
    expect(media[0]!.meta.lesson_id).toBe(first.id);
    expect(fs.existsSync(created.media.abs(media[0]!.path))).toBe(true);

    const again = await fetch(`${base}/api/course-packages/import`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canvas_id: canvasB, content_base64: zip.toString("base64") }),
    });
    expect(again.status).toBe(409);
  });
});
