import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { LessonBlock, RetrievedChunk } from "@canvas-learn/shared";
import { createApp } from "../src/app.js";
import { attributeBlocks, citationForQuote } from "../src/pipeline/citations.js";
import { CourseRepo } from "../src/db/courseRepos.js";
import { CanvasRepo } from "../src/db/repos.js";
import { MaterialRepo } from "../src/db/learningRepos.js";
import { ChunkRepo } from "../src/db/chunkRepos.js";

const LIGHT = "Chlorophyll inside the chloroplast absorbs red and blue light. The green light is reflected, which is why leaves look green.";
const CALVIN = "The Calvin cycle fixes carbon dioxide into sugar using ATP from the light reactions.";

function chunk(id: string, ord: number, text: string, start: number, materialId = "11111111-1111-4111-8111-111111111111"): RetrievedChunk {
  return {
    chunk_id: id,
    material_id: materialId,
    material_title: "Biology notes",
    ord,
    text,
    score: 1,
    start_char: start,
    end_char: start + text.length,
    page: null, at_ms: null,
  };
}

const c1 = chunk("22222222-2222-4222-8222-222222222222", 0, LIGHT, 0);
const c2 = chunk("33333333-3333-4333-8333-333333333333", 1, CALVIN, 200);

describe("block attribution", () => {
  it("cites a block to the passage it was written from, with a verbatim quote and offsets", () => {
    const blocks: LessonBlock[] = [
      { type: "heading", text: "Chlorophyll and green light" },
      { type: "prose", text: "Chlorophyll absorbs red and blue light, while the green light is reflected back." },
    ];
    const citations = attributeBlocks(blocks, [c1, c2]);
    expect(citations).toHaveLength(2);
    for (const c of citations) {
      expect(c.citation.chunk_id).toBe(c1.chunk_id);
      expect(c.citation.material_title).toBe("Biology notes");
      expect(c.citation.label).toBe("passage 1");
      expect(LIGHT).toContain(c.citation.quote);
      expect(c.citation.start_char).toBeGreaterThanOrEqual(c1.start_char);
      expect(c.citation.end_char).toBeLessThanOrEqual(c1.end_char);
    }
  });

  it("narrows a multi-sentence passage to the clause that actually supports the block", () => {
    const blocks: LessonBlock[] = [
      { type: "prose", text: "Green light is reflected away, which is why leaves look green to us." },
    ];
    const [out] = attributeBlocks(blocks, [c1]);
    expect(out).toBeDefined();
    const quote = out!.citation.quote;
    expect(quote).toContain("green light is reflected");
    expect(quote).not.toContain("absorbs red and blue light");
    expect(out!.citation.start_char).toBe(LIGHT.indexOf("The green light"));
    expect(out!.citation.end_char).toBe(LIGHT.length);
  });

  it("picks the Calvin passage for a block about sugar", () => {
    const citations = attributeBlocks(
      [{ type: "prose", text: "The Calvin cycle uses ATP to fix carbon dioxide into sugar." }],
      [c1, c2],
    );
    expect(citations).toHaveLength(1);
    expect(citations[0]!.citation.chunk_id).toBe(c2.chunk_id);
    expect(CALVIN).toContain(citations[0]!.citation.quote);
  });

  it("leaves a block uncited when no passage supports it", () => {
    const citations = attributeBlocks(
      [{ type: "prose", text: "Mitochondria oxidise glucose to release energy for the cell." }],
      [c1, c2],
    );
    expect(citations).toHaveLength(0);
  });

  it("never invents a citation when a block shares only one common word", () => {
    expect(attributeBlocks([{ type: "prose", text: "The light is bright today." }], [c1])).toHaveLength(0);
  });

  it("returns nothing when the workspace has no indexed passages", () => {
    expect(attributeBlocks([{ type: "prose", text: LIGHT }], [])).toHaveLength(0);
  });

  it("matches a video scene quote back to a lesson citation", () => {
    const citations = [
      { quote: "Chlorophyll absorbs red and blue light.", citation: { material_id: c1.material_id, material_title: "Biology notes", chunk_id: c1.chunk_id, quote: "Chlorophyll inside the chloroplast absorbs red and blue light.", start_char: 0, end_char: 60, page: null, at_ms: null, label: "passage 1" } },
    ];
    expect(citationForQuote("Chlorophyll absorbs red and blue light", citations)?.chunk_id).toBe(c1.chunk_id);
    expect(citationForQuote("Mitochondria and glucose", citations)).toBeNull();
  });
});

describe("citation report and generated lessons", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasId: string;
  let otherId: string;
  let courseId: string;

  const PLAN = { title: "Photosynthesis", goal: "Explain light capture", modules: [{ title: "Light", lessons: [{ title: "Chlorophyll", objective: "Explain absorption", est_minutes: 3 }] }] };
  const CONTENT = {
    blocks: [
      { type: "heading", text: "Chlorophyll and light" },
      { type: "prose", text: "Chlorophyll absorbs red and blue light inside the chloroplast, and the green light is reflected." },
      { type: "prose", text: "The Calvin cycle fixes carbon dioxide into sugar using ATP." },
      { type: "callout", text: "Mitochondria are a different organelle entirely." },
      { type: "source", quote: "Chlorophyll inside the chloroplast absorbs red and blue light.", label: "Notes" },
    ],
  };

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-cite-"));
    created = createApp(path.join(dir, "app.db"), { embedder: { model: "off", available: async () => false, embed: async () => [] } });
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;

    const mk = async (title: string) => {
      const r = await fetch(`${base}/api/canvases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      return ((await r.json()) as { id: string }).id;
    };
    canvasId = await mk("Biology");
    otherId = await mk("History");

    const materialId = crypto.randomUUID();
    new MaterialRepo(created.dbForTests).insert({
      id: materialId,
      kind: "text",
      title: "Biology notes",
      content: `${LIGHT}\n\n${CALVIN}`,
      char_count: LIGHT.length + CALVIN.length,
      canvas_id: canvasId,
      summary: "",
      key_points: [],
      concepts: [],
      pages: [],
      time_map: [],
      indexed_at: Date.now(),
      chunk_count: 2,
      created_at: Date.now(),
    });
    new ChunkRepo(created.dbForTests).replaceForMaterial(canvasId, materialId, [
      { text: LIGHT, start_char: 0, end_char: LIGHT.length },
      { text: CALVIN, start_char: LIGHT.length + 2, end_char: LIGHT.length + 2 + CALVIN.length },
    ]);

    Object.assign(created.router, {
      generateJsonWithRetry: async (_role: string, req: { prompt: string }) => (req.prompt.includes("Design the course plan") ? PLAN : CONTENT),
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

  const post = (url: string, body?: unknown) =>
    fetch(`${base}${url}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });

  it("attaches citations while writing a lesson, and reports what stays unsourced", { timeout: 30_000 }, async () => {
    const planRes = await post(`/api/canvases/${canvasId}/courses/plan`, { topic: "chlorophyll" });
    expect(planRes.status).toBe(200);
    const { plan } = (await planRes.json()) as { plan: typeof PLAN };
    const createdCourse = await post(`/api/canvases/${canvasId}/courses`, { plan });
    courseId = ((await createdCourse.json()) as { course: { id: string } }).course.id;

    const gen = await post(`/api/courses/${courseId}/generate?canvas_id=${canvasId}`);
    expect(gen.status).toBe(202);
    expect(await created.jobs.runOnce()).toBe(true);

    const { course } = (await (await fetch(`${base}/api/courses/${courseId}?canvas_id=${canvasId}`)).json()) as {
      course: { modules: { lessons: { content: { blocks: unknown[]; citations: { block_index: number; citation: { quote: string; label: string } }[] } }[] }[] };
    };
    const content = course.modules[0]!.lessons[0]!.content;
    expect(content.citations.length).toBeGreaterThan(0);
    const cited = content.citations.map((c) => c.block_index);
    expect(cited).toContain(1); // prose about chlorophyll
    expect(cited).toContain(4); // the source block
    expect(cited).not.toContain(3); // the mitochondrial callout is not in the source

    const report = await fetch(`${base}/api/courses/${courseId}/citations?canvas_id=${canvasId}`);
    expect(report.status).toBe(200);
    const body = (await report.json()) as {
      totals: { blocks: number; cited: number; unsourced: number };
      lessons: { cited_blocks: number; unsourced_blocks: number }[];
      materials: { title: string; citations: number }[];
    };
    expect(body.totals.blocks).toBe(5); // every teaching block counts; only "check" is excluded
    expect(body.totals.cited).toBeGreaterThanOrEqual(2);
    expect(body.totals.cited + body.totals.unsourced).toBe(body.totals.blocks);
    expect(body.lessons[0]!.cited_blocks + body.lessons[0]!.unsourced_blocks).toBe(body.totals.blocks);
    expect(body.materials[0]!.title).toBe("Biology notes");

    // The other workspace cannot read this report.
    expect((await fetch(`${base}/api/courses/${courseId}/citations?canvas_id=${otherId}`)).status).toBe(404);
  });

});
