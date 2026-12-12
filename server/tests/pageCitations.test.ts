import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
import { extractPdfDocument } from "../src/util/pdfText.js";
import { attributeBlocks } from "../src/pipeline/citations.js";
import { retrieve } from "../src/retrieval/retrieve.js";
import type { RetrievedChunk } from "@canvas-learn/shared";

const dirs: string[] = [];

/** A minimal two-page PDF with a readable page tree and plain content streams. */
function twoPagePdf(pages: [string, string]): Buffer {
  const content = (text: string) =>
    `BT /F1 12 Tf 72 720 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>",
    "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
    `<< /Length ${content(pages[0]).length} >>\nstream\n${content(pages[0])}\nendstream`,
    `<< /Length ${content(pages[1]).length} >>\nstream\n${content(pages[1])}\nendstream`,
  ];
  const body = objects.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join("");
  return Buffer.from(`%PDF-1.4\n${body}trailer\n<< /Root 1 0 R >>\n%%EOF\n`, "latin1");
}

const PAGE_ONE = "Chlorophyll absorbs red and blue light inside the chloroplast.";
const PAGE_TWO = "The Calvin cycle fixes carbon dioxide into sugar using ATP from the light reactions.";

async function tempApp(): Promise<{ app: ReturnType<typeof createApp>; base: string; canvas: string; close: () => Promise<void> }> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-pages-"));
  dirs.push(dir);
  const app = createApp(path.join(dir, "app.db"), {
    embedder: { model: "off", available: async () => false, embed: async () => [] },
  });
  const server = app.app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", () => r()));
  const port = (server.address() as { port: number }).port;
  const base = `http://127.0.0.1:${port}`;
  const canvas = (await (
    await fetch(`${base}/api/canvases`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Pages" }),
    })
  ).json()) as { id: string };
  return {
    app,
    base,
    canvas: canvas.id,
    close: async () => {
      await new Promise<void>((r) => server.close(() => r()));
      app.close();
    },
  };
}

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("PDF page locators", () => {
  it("reads pages in tree order with offsets that slice back to the same text", () => {
    const doc = extractPdfDocument(twoPagePdf([PAGE_ONE, PAGE_TWO]));
    expect(doc.pages.map((p) => p.page)).toEqual([1, 2]);
    expect(doc.text.slice(doc.pages[0]!.start, doc.pages[0]!.end)).toContain("Chlorophyll");
    expect(doc.text.slice(doc.pages[1]!.start, doc.pages[1]!.end)).toContain("Calvin cycle");
  });

  it("stores the page map, numbers passages, and serves a cited excerpt", async () => {
    const { app, base, canvas, close } = await tempApp();
    try {
      const upload = await fetch(`${base}/api/materials/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: "biology.pdf",
          content_base64: twoPagePdf([PAGE_ONE, PAGE_TWO]).toString("base64"),
          canvas_id: canvas,
        }),
      });
      expect(upload.status).toBe(201);
      const material = (await upload.json()) as { id: string; kind: string; pages: { page: number }[] };
      expect(material.kind).toBe("pdf");
      expect(material.pages.map((p) => p.page)).toEqual([1, 2]);

      await app.jobs.runOnce();
      const chunks = app.repos.chunkRepo.listForMaterial(canvas, material.id);
      expect(chunks.map((c) => c.page)).toEqual([1, 2]);

      const calvinAt = app.repos.materialRepo.get(material.id)!.content.indexOf("The Calvin");
      const excerpt = (await (
        await fetch(`${base}/api/materials/${material.id}/excerpt?canvas_id=${canvas}&start=${calvinAt}&end=${calvinAt + 40}`)
      ).json()) as { page: number | null; text: string; window_start: number };
      expect(excerpt.page).toBe(2);
      expect(excerpt.text.slice(calvinAt - excerpt.window_start, calvinAt - excerpt.window_start + 40)).toContain("Calvin cycle");
    } finally {
      await close();
    }
  });

  it("labels a citation with its page instead of a passage number", () => {
    const chunk: RetrievedChunk = {
      chunk_id: "22222222-2222-4222-8222-222222222222",
      material_id: "11111111-1111-4111-8111-111111111111",
      material_title: "Biology notes",
      ord: 4,
      text: PAGE_TWO,
      score: 0.9,
      start_char: 0,
      end_char: PAGE_TWO.length,
      page: 2,
      at_ms: null,
    };
    const [cited] = attributeBlocks([{ type: "prose", text: "The Calvin cycle fixes carbon dioxide into sugar using ATP." }], [chunk]);
    expect(cited?.citation.page).toBe(2);
    expect(cited?.citation.label).toBe("page 2");
  });

  it("carries the page through retrieval so generated citations can use it", async () => {
    const { app, base, canvas, close } = await tempApp();
    try {
      app.repos.materialRepo.insert({
        id: crypto.randomUUID(),
        kind: "pdf",
        title: "Two pages",
        content: `${PAGE_ONE}\n\n${PAGE_TWO}`,
        char_count: PAGE_ONE.length + PAGE_TWO.length + 2,
        canvas_id: canvas,
        summary: "",
        key_points: [],
        concepts: [],
        pages: [
          { page: 1, start: 0, end: PAGE_ONE.length },
          { page: 2, start: PAGE_ONE.length + 2, end: PAGE_ONE.length + 2 + PAGE_TWO.length },
        ],
        time_map: [],
        indexed_at: null,
        chunk_count: 0,
        created_at: Date.now(),
      });
      app.repos.chunkRepo.replaceForMaterial(canvas, app.repos.materialRepo.list(canvas)[0]!.id, [
        { text: PAGE_ONE, start_char: 0, end_char: PAGE_ONE.length, page: 1 },
        { text: PAGE_TWO, start_char: PAGE_ONE.length + 2, end_char: PAGE_ONE.length + 2 + PAGE_TWO.length, page: 2 },
      ]);
      const chunks = await retrieve({ chunks: app.repos.chunkRepo, embedder: undefined }, { canvasId: canvas, query: "Calvin cycle ATP" });
      const withPage = chunks.chunks.find((c) => c.text.includes("Calvin"));
      expect(withPage?.page).toBe(2);
    } finally {
      await close();
    }
  });
});
