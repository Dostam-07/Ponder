import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { ChunkRepo } from "../src/db/chunkRepos.js";
import { CanvasRepo } from "../src/db/repos.js";
import { MaterialRepo } from "../src/db/learningRepos.js";
import { retrieve, chunksToGrounding } from "../src/retrieval/retrieve.js";
import { buildCourseGrounding } from "../src/jobs/courseJob.js";
import type { Embedder } from "../src/embeddings/ollama.js";
import { makeDocx } from "./zipFixture.js";

const LIGHT = "The light reactions happen in the thylakoid membrane and produce ATP and NADPH for the cell.";
const CALVIN = "The Calvin cycle fixes carbon dioxide into sugar using the ATP made earlier in the chloroplast.";
const UNRELATED = "Mitochondria oxidise glucose to release energy for the cell in a completely different process.";

const fakeEmbedder: Embedder = {
  model: "fake-embed",
  available: async () => true,
  embed: async (texts: string[]) =>
    texts.map((t) => {
      const v = new Float32Array(4);
      if (/calvin|carbon|sugar/i.test(t)) v[0] = 1;
      if (/light|thylakoid|atp|nadph/i.test(t)) v[1] = 1;
      if (/mitochondri|glucose/i.test(t)) v[2] = 1;
      v[3] = 0.2;
      const norm = Math.hypot(...v);
      for (let i = 0; i < v.length; i++) v[i]! /= norm;
      return v;
    }),
};

describe("retrieval", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasA: string;
  let canvasB: string;
  let materialA: string;
  let chunks: ChunkRepo;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-retrieval-"));
    created = createApp(path.join(dir, "app.db"), {
      embedder: { model: "off", available: async () => false, embed: async () => [] },
    });
    await new Promise<void>((resolve, reject) => {
      const srv = created.app.listen(0, "127.0.0.1", () => resolve());
      srv.once("error", reject);
      server = srv;
    });
    const addr = server!.address();
    if (!addr || typeof addr === "string") throw new Error("expected TCP address");
    base = `http://127.0.0.1:${addr.port}`;

    const canvases = new CanvasRepo(created.dbForTests);
    canvasA = canvases.create("Biology").id;
    canvasB = canvases.create("Other").id;
    const materials = new MaterialRepo(created.dbForTests);
    materialA = crypto.randomUUID();
    const now = Date.now();
    materials.insert({
      id: materialA,
      kind: "text",
      title: "Chloroplast notes",
      content: `${LIGHT}\n\n${CALVIN}\n\n${UNRELATED}`,
      char_count: 200,
      canvas_id: canvasA,
      summary: "",
      key_points: [],
      concepts: [],
      pages: [],
      time_map: [],
      indexed_at: null,
      chunk_count: 0,
      created_at: now,
    });
    chunks = new ChunkRepo(created.dbForTests);
    chunks.replaceForMaterial(canvasA, materialA, [
      { text: LIGHT, start_char: 0, end_char: LIGHT.length, embedding: fakeEmbedderVectors(LIGHT), embedding_model: "fake-embed" },
      { text: CALVIN, start_char: 0, end_char: CALVIN.length, embedding: fakeEmbedderVectors(CALVIN), embedding_model: "fake-embed" },
      { text: UNRELATED, start_char: 0, end_char: UNRELATED.length, embedding: fakeEmbedderVectors(UNRELATED), embedding_model: "fake-embed" },
    ]);
    materials.updateIndexState(materialA, 3);

    // A decoy in another workspace: retrieval must never see it.
    const other = crypto.randomUUID();
    materials.insert({
      id: other,
      kind: "text",
      title: "Other workspace notes",
      content: CALVIN,
      char_count: CALVIN.length,
      canvas_id: canvasB,
      summary: "",
      key_points: [],
      concepts: [],
      pages: [],
      time_map: [],
      indexed_at: null,
      chunk_count: 0,
      created_at: now,
    });
    chunks.replaceForMaterial(canvasB, other, [{ text: CALVIN, start_char: 0, end_char: CALVIN.length }]);
  });

  function fakeEmbedderVectors(text: string): Float32Array {
    const v = /calvin|carbon|sugar/i.test(text) ? [1, 0, 0, 0.2] : /light|thylakoid|atp|nadph/i.test(text) ? [0, 1, 0, 0.2] : [0, 0, 1, 0.2];
    const norm = Math.hypot(...v);
    return Float32Array.from(v.map((x) => x / norm));
  }

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    created.close();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows may hold the WAL briefly
    }
  });

  it("ranks the passage that answers the query, and only inside the workspace", async () => {
    const lexical = await retrieve({ chunks }, { canvasId: canvasA, query: "calvin cycle carbon dioxide", mode: "lexical" });
    expect(lexical.mode).toBe("lexical");
    expect(lexical.chunks[0]?.text).toBe(CALVIN);
    expect(lexical.chunks.map((c) => c.text)).not.toContain(UNRELATED);
    expect(lexical.chunks.every((c) => c.material_title === "Chloroplast notes")).toBe(true);

    const other = await retrieve({ chunks }, { canvasId: canvasB, query: "calvin cycle" });
    expect(other.chunks).toHaveLength(1);
    expect(other.chunks[0]!.material_title).toBe("Other workspace notes");
  });

  it("uses embeddings when the model is available", async () => {
    const vector = await retrieve({ chunks, embedder: fakeEmbedder }, { canvasId: canvasA, query: "where does the calvin cycle fix carbon" });
    expect(vector.mode).toBe("vector");
    expect(vector.chunks[0]?.text).toBe(CALVIN);
    expect(vector.chunks[0]!.score).toBeGreaterThan(0.9);
  });

  it("says why it fell back to keywords instead of pretending to be semantic", async () => {
    const fallback = await retrieve(
      {
        chunks,
        embedder: {
          model: "missing",
          available: async () => false,
          embed: async () => {
            throw new Error("should not be called");
          },
        },
      },
      { canvasId: canvasA, query: "light reactions" },
    );
    expect(fallback.mode).toBe("lexical");
    expect(fallback.note).toMatch(/keyword/i);
  });

  it("caps returned text at the caller's budget", async () => {
    const res = await retrieve({ chunks }, { canvasId: canvasA, query: "chloroplast cell", budgetChars: 200 });
    const total = res.chunks.reduce((n, c) => n + c.text.length, 0);
    expect(total).toBeLessThanOrEqual(200);
    expect(res.chunks.length).toBeGreaterThan(0);
  });

  it("builds lesson grounding from the matching passage, not the first 12k characters", async () => {
    const filler = "Filler sentence that says almost nothing relevant. ".repeat(120);
    const materials = new MaterialRepo(created.dbForTests);
    materials.insert({
      id: crypto.randomUUID(),
      kind: "text",
      title: "Long reader",
      content: `${filler}\n\n${CALVIN}`,
      char_count: filler.length + CALVIN.length,
      canvas_id: canvasA,
      summary: "",
      key_points: [],
      concepts: [],
      pages: [],
      time_map: [],
      indexed_at: null,
      chunk_count: 0,
      created_at: Date.now(),
    });
    const grounding = await buildCourseGrounding(
      canvasA,
      null,
      { materials, nodes: created.repos.nodeRepo, chunks, embedder: fakeEmbedder },
      "how does the calvin cycle make sugar",
    );
    expect(grounding.text).toContain("Calvin cycle");
    expect(grounding.text.length).toBeLessThan(9000);
    expect(grounding.text).not.toContain("Filler sentence that says almost nothing relevant. ".repeat(30));
  });

  it("ingests an uploaded .docx into passages that the search endpoint returns", async () => {
    const docx = makeDocx([LIGHT, CALVIN]);
    const upload = await fetch(`${base}/api/materials/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filename: "chloroplast.docx",
        content_base64: docx.toString("base64"),
        canvas_id: canvasA,
      }),
    });
    expect(upload.status).toBe(201);
    const material = (await upload.json()) as { id: string; kind: string; chunk_count: number };
    expect(material.kind).toBe("docx");

    expect(await created.jobs.runOnce()).toBe(true);
    const stored = created.repos.materialRepo.get(material.id)!;
    expect(stored.chunk_count).toBeGreaterThan(0);
    expect(stored.indexed_at).toBeGreaterThan(0);

    const found = (await (await fetch(`${base}/api/canvases/${canvasA}/retrieve?q=calvin%20cycle%20sugar`)).json()) as {
      mode: string;
      chunks: { text: string; material_title: string }[];
    };
    expect(found.chunks.length).toBeGreaterThan(0);
    expect(found.chunks[0]!.text).toMatch(/Calvin/);
    expect(found.chunks.some((c) => c.material_title === "chloroplast")).toBe(true);

    // The other workspace cannot reach it, even with the real id.
    const foreign = await fetch(`${base}/api/canvases/${canvasB}/retrieve?q=calvin&material_id=${material.id}`);
    expect(foreign.status).toBe(404);
    const emptyForB = (await (await fetch(`${base}/api/canvases/${canvasB}/retrieve?q=calvin`)).json()) as { chunks: { material_title: string }[] };
    expect(emptyForB.chunks.every((c) => c.material_title !== "chloroplast")).toBe(true);
  });

  it("keeps the extractor's text when no embedding model exists", async () => {
    const grounding = chunksToGrounding([
      {
        chunk_id: crypto.randomUUID(),
        material_id: materialA,
        material_title: "Chloroplast notes",
        ord: 1,
        text: CALVIN,
        score: 1,
        start_char: 0,
        end_char: CALVIN.length,
        page: null, at_ms: null,
      },
    ]);
    expect(grounding).toContain("[Chloroplast notes · passage 2]");
    expect(grounding).toContain(CALVIN);
  });
});
