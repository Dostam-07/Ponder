import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import { languageDirective, languageLabel } from "@canvas-learn/shared";
import { createApp } from "../src/app.js";

describe("content language", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvasA: string;
  let canvasB: string;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-lang-"));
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

  it("defaults to English and stores a per-workspace choice", async () => {
    const before = (await (await fetch(`${base}/api/canvases/${canvasA}/language`)).json()) as { language: string };
    expect(before.language).toBe("en");

    const put = await fetch(`${base}/api/canvases/${canvasA}/language`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: "es" }),
    });
    expect(put.status).toBe(200);
    expect(((await put.json()) as { language: string }).language).toBe("es");

    const after = (await (await fetch(`${base}/api/canvases/${canvasA}/language`)).json()) as { language: string };
    expect(after.language).toBe("es");
    const other = (await (await fetch(`${base}/api/canvases/${canvasB}/language`)).json()) as { language: string };
    expect(other.language).toBe("en");
  });

  it("refuses an unsupported language and names the choice in the prompt directive", async () => {
    const bad = await fetch(`${base}/api/canvases/${canvasA}/language`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: "klingon" }),
    });
    expect(bad.status).toBe(400);

    const directive = languageDirective("ja");
    expect(directive).toContain(languageLabel("ja"));
    expect(directive).toContain("Quote source passages exactly");
  });
});
