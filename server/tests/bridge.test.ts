import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server } from "node:http";
import type { SourceMaterial } from "@canvas-learn/shared";
import { createApp } from "../src/app.js";

describe("local agent bridge", () => {
  let dir: string;
  let base: string;
  let server: Server | undefined;
  let created: ReturnType<typeof createApp>;
  let canvas: string;
  let other: string;
  let sourceId: string;

  const call = (token: string | null, route: string, init: RequestInit = {}) =>
    fetch(`${base}/api/bridge${route}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
    });

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "ponder-bridge-"));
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
    canvas = await mk();
    other = await mk();
    sourceId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const material: SourceMaterial = {
      id: sourceId,
      kind: "text",
      title: "Bridge notes",
      content: "A local bridge is opt-in and token gated.",
      char_count: 38,
      canvas_id: canvas,
      summary: "",
      key_points: [],
      concepts: [],
      pages: [],
      time_map: [],
      indexed_at: null,
      chunk_count: 0,
      created_at: Date.now(),
    };
    created.repos.materialRepo.insert(material);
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

  it("is off by default and refuses calls without a token", async () => {
    const status = (await (await fetch(`${base}/api/canvases/${canvas}/bridge`)).json()) as { enabled: boolean };
    expect(status.enabled).toBe(false);
    expect((await call(null, "/workspace")).status).toBe(401);
    expect((await call("pbr_not_a_real_token", "/workspace")).status).toBe(401);
  });

  it("enables with a token, scopes reads, and only exposes its own workspace", async () => {
    const enabled = await fetch(`${base}/api/canvases/${canvas}/bridge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scopes: ["read"] }),
    });
    expect(enabled.status).toBe(201);
    const { token } = (await enabled.json()) as { token: string };
    expect(token.startsWith("pbr_")).toBe(true);

    const workspace = await call(token, "/workspace");
    expect(workspace.status).toBe(200);
    const body = (await workspace.json()) as { id: string; sources: number; courses: number };
    expect(body.id).toBe(canvas);
    expect(body.sources).toBe(1);

    const sources = (await (await call(token, "/sources")).json()) as { sources: { id: string; title: string }[] };
    expect(sources.sources.map((s) => s.id)).toEqual([sourceId]);
    expect((await call(token, `/sources/${sourceId}`)).status).toBe(200);

    // read scope cannot create
    const refused = await call(token, "/courses", {
      method: "POST",
      body: JSON.stringify({ plan: { title: "Nope", goal: "", modules: [{ title: "M", lessons: [{ title: "L", objective: "O" }] }] } }),
    });
    expect(refused.status).toBe(403);
    expect((await (await call(token, "/workspace")).json()) as { id: string }).toBeDefined();

    // the other workspace has no bridge
    const otherStatus = (await (await fetch(`${base}/api/canvases/${other}/bridge`)).json()) as { enabled: boolean };
    expect(otherStatus.enabled).toBe(false);
  });

  it("creates a course inside the token workspace, logs every call, and revokes at once", async () => {
    const enabled = await fetch(`${base}/api/canvases/${canvas}/bridge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scopes: ["read", "course_create"] }),
    });
    const { token } = (await enabled.json()) as { token: string };

    const plan = {
      title: "Bridge course",
      goal: "Prove the bridge can write",
      modules: [{ title: "One", lessons: [{ title: "First", objective: "Say what a bridge is", est_minutes: 3 }] }],
    };
    const made = await call(token, "/courses", { method: "POST", body: JSON.stringify({ plan, source_id: sourceId }) });
    expect(made.status).toBe(201);
    const madeBody = (await made.json()) as { course: { id: string; title: string; canvas_id: string } };
    expect(madeBody.course.title).toBe("Bridge course");
    expect(madeBody.course.canvas_id).toBe(canvas);

    const listed = (await (await call(token, "/courses")).json()) as { courses: { id: string }[] };
    expect(listed.courses.some((c) => c.id === madeBody.course.id)).toBe(true);

    const log = (await (await fetch(`${base}/api/canvases/${canvas}/bridge/log`)).json()) as {
      entries: { method: string; path: string; status: number }[];
    };
    expect(log.entries.some((e) => e.method === "POST" && e.path.includes("/api/bridge/courses") && e.status === 201)).toBe(true);

    // rotate: the previous token is dead immediately
    const rotated = await fetch(`${base}/api/canvases/${canvas}/bridge`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scopes: ["read", "course_create"] }),
    });
    const next = (await rotated.json()) as { token: string };
    expect((await call(token, "/workspace")).status).toBe(401);
    expect((await call(next.token, "/workspace")).status).toBe(200);

    await fetch(`${base}/api/canvases/${canvas}/bridge`, { method: "DELETE" });
    expect((await call(next.token, "/workspace")).status).toBe(401);
  });
});
