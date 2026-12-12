/**
 * Local embeddings through Ollama.
 *
 * Optional by design: when no embedding model is installed, ingestion still
 * chunks sources and retrieval falls back to lexical search and says so. We
 * never invent vectors or send content to a paid API to make search look smarter.
 */

export interface Embedder {
  readonly model: string;
  available(): Promise<boolean>;
  embed(texts: string[]): Promise<Float32Array[]>;
}

export class OllamaEmbedder implements Embedder {
  readonly model: string;
  private base: string;
  private known: boolean | null = null;

  constructor(baseUrl = process.env.OLLAMA_BASE_URL?.trim() || "http://127.0.0.1:11434", model = process.env.CANVAS_EMBED_MODEL?.trim() || "nomic-embed-text") {
    this.base = baseUrl.replace(/\/$/, "");
    this.model = model;
  }

  async available(): Promise<boolean> {
    if (this.known !== null) return this.known;
    try {
      const res = await fetch(`${this.base}/api/tags`, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) return (this.known = false);
      const body = (await res.json()) as { models?: { name?: string }[] };
      const want = this.model.split(":")[0]!;
      this.known = (body.models ?? []).some((m) => (m.name ?? "").split(":")[0] === want);
      return this.known;
    } catch {
      return (this.known = false);
    }
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (texts.length === 0) return [];
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += 16) {
      const batch = texts.slice(i, i + 16);
      out.push(...(await this.embedBatch(batch)));
    }
    return out;
  }

  private async embedBatch(batch: string[]): Promise<Float32Array[]> {
    // /api/embed is batched and current; /api/embeddings is the older per-prompt route.
    try {
      const res = await fetch(`${this.base}/api/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: this.model, input: batch }),
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok) {
        const body = (await res.json()) as { embeddings?: number[][] };
        if (Array.isArray(body.embeddings) && body.embeddings.length === batch.length) {
          return body.embeddings.map((v) => Float32Array.from(v));
        }
      }
    } catch {
      // fall through to the per-prompt route
    }

    const out: Float32Array[] = [];
    for (const text of batch) {
      const res = await fetch(`${this.base}/api/embeddings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: this.model, prompt: text }),
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok) throw new Error(`Embedding failed (HTTP ${res.status})`);
      const body = (await res.json()) as { embedding?: number[] };
      if (!Array.isArray(body.embedding) || body.embedding.length === 0) throw new Error("Embedding model returned no vector");
      out.push(Float32Array.from(body.embedding));
    }
    return out;
  }
}

/** One embedder per process; availability is cached after the first probe. */
let shared: OllamaEmbedder | null = null;
export function defaultEmbedder(): OllamaEmbedder {
  if (!shared) shared = new OllamaEmbedder();
  return shared;
}
