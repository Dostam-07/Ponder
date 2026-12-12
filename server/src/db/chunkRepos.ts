import { and, asc, eq, sql } from "drizzle-orm";
import { materialChunks, sourceMaterials } from "./schema.js";
import type { Db } from "./client.js";

export function encodeEmbedding(vec: Float32Array): Buffer {
  const buf = Buffer.allocUnsafe(vec.length * 4);
  for (let i = 0; i < vec.length; i++) buf.writeFloatLE(vec[i]!, i * 4);
  return buf;
}

export function decodeEmbedding(buf: Buffer): Float32Array {
  const out = new Float32Array(buf.length >> 2);
  for (let i = 0; i < out.length; i++) out[i] = buf.readFloatLE(i * 4);
  return out;
}

export interface ChunkRow {
  id: string;
  canvas_id: string;
  material_id: string;
  ord: number;
  text: string;
  start_char: number;
  end_char: number;
  page: number | null;
  time_ms: number | null;
  embedding: Buffer | null;
  embedding_model: string | null;
  dims: number | null;
}

export interface ChunkWithSource extends ChunkRow {
  material_title: string;
}

export interface NewChunk {
  text: string;
  start_char: number;
  end_char: number;
  page?: number | null;
  time_ms?: number | null;
  embedding?: Float32Array | null;
  embedding_model?: string | null;
}

export class ChunkRepo {
  constructor(private db: Db) {}

  /** Replace a source's passages atomically: a half-indexed source is never visible. */
  replaceForMaterial(canvasId: string, materialId: string, chunks: NewChunk[]): number {
    const now = Date.now();
    this.db.transaction((tx) => {
      tx.delete(materialChunks).where(and(eq(materialChunks.material_id, materialId), eq(materialChunks.canvas_id, canvasId))).run();
      chunks.forEach((c, ord) => {
        tx.insert(materialChunks)
          .values({
            id: crypto.randomUUID(),
            canvas_id: canvasId,
            material_id: materialId,
            ord,
            text: c.text,
            start_char: c.start_char,
            end_char: c.end_char,
            page: c.page ?? null,
            time_ms: c.time_ms ?? null,
            embedding: c.embedding ? encodeEmbedding(c.embedding) : null,
            embedding_model: c.embedding_model ?? null,
            dims: c.embedding?.length ?? null,
            created_at: now,
          })
          .run();
      });
    });
    return chunks.length;
  }

  listForCanvas(canvasId: string): ChunkWithSource[] {
    return this.db
      .select({
        id: materialChunks.id,
        canvas_id: materialChunks.canvas_id,
        material_id: materialChunks.material_id,
        ord: materialChunks.ord,
        text: materialChunks.text,
        start_char: materialChunks.start_char,
        end_char: materialChunks.end_char,
        page: materialChunks.page,
        time_ms: materialChunks.time_ms,
        embedding: materialChunks.embedding,
        embedding_model: materialChunks.embedding_model,
        dims: materialChunks.dims,
        material_title: sourceMaterials.title,
      })
      .from(materialChunks)
      .innerJoin(sourceMaterials, eq(sourceMaterials.id, materialChunks.material_id))
      .where(eq(materialChunks.canvas_id, canvasId))
      .orderBy(asc(materialChunks.material_id), asc(materialChunks.ord))
      .all();
  }

  listForMaterial(canvasId: string, materialId: string): ChunkRow[] {
    return this.db
      .select()
      .from(materialChunks)
      .where(and(eq(materialChunks.canvas_id, canvasId), eq(materialChunks.material_id, materialId)))
      .orderBy(asc(materialChunks.ord))
      .all();
  }

  countForMaterial(materialId: string): number {
    const r = this.db
      .select({ n: sql<number>`COUNT(*)` })
      .from(materialChunks)
      .where(eq(materialChunks.material_id, materialId))
      .get();
    return r?.n ?? 0;
  }

  countEmbedded(canvasId: string, materialId?: string): number {
    const where = materialId
      ? and(eq(materialChunks.canvas_id, canvasId), eq(materialChunks.material_id, materialId), sql`embedding IS NOT NULL`)
      : and(eq(materialChunks.canvas_id, canvasId), sql`embedding IS NOT NULL`);
    const r = this.db.select({ n: sql<number>`COUNT(*)` }).from(materialChunks).where(where).get();
    return r?.n ?? 0;
  }

  deleteForMaterial(canvasId: string, materialId: string) {
    this.db.delete(materialChunks).where(and(eq(materialChunks.canvas_id, canvasId), eq(materialChunks.material_id, materialId))).run();
  }
}
