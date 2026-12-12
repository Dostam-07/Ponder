import crypto from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import type { BridgeScope, BridgeLogEntry } from "@canvas-learn/shared";
import type { Db } from "./client.js";
import { appState, bridgeCalls, canvases } from "./schema.js";

/**
 * Token handling for the local bridge. Only a SHA-256 hash and a short prefix are
 * stored, so reading the database does not reveal a usable token. Validation
 * reads the row on every request, which makes disabling or rotating immediate.
 */

export interface BridgeConfig {
  hash: string;
  prefix: string;
  scopes: BridgeScope[];
  created_at: number;
  last_used_at: number | null;
}

const key = (canvasId: string) => `bridge:${canvasId}`;

export function newBridgeToken(): string {
  return `pbr_${crypto.randomBytes(32).toString("base64url")}`;
}

export function hashBridgeToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

export function tokenPrefix(token: string): string {
  return token.slice(0, 12);
}

/** Loopback only: the bridge is a local tool, never a LAN service. */
export function isLoopback(ip: string | undefined): boolean {
  if (!ip) return false;
  return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

export class BridgeRepo {
  constructor(private db: Db) {}

  config(canvasId: string): BridgeConfig | null {
    const row = this.db.select().from(appState).where(eq(appState.key, key(canvasId))).get();
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.value) as BridgeConfig;
      if (!parsed.hash || !Array.isArray(parsed.scopes)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  save(canvasId: string, config: BridgeConfig): void {
    const value = JSON.stringify(config);
    this.db
      .insert(appState)
      .values({ key: key(canvasId), value })
      .onConflictDoUpdate({ target: appState.key, set: { value } })
      .run();
  }

  remove(canvasId: string): void {
    this.db.delete(appState).where(eq(appState.key, key(canvasId))).run();
  }

  /** Resolve a bearer token to its workspace, or null. */
  resolve(token: string): { canvas_id: string; config: BridgeConfig } | null {
    const hash = hashBridgeToken(token);
    const rows = this.db
      .select({ key: appState.key, value: appState.value })
      .from(appState)
      .where(sql`${appState.key} LIKE 'bridge:%'`)
      .all();
    for (const row of rows) {
      const canvasId = row.key.slice("bridge:".length);
      const config = this.config(canvasId);
      if (config && crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(config.hash, "hex"))) {
        return { canvas_id: canvasId, config };
      }
    }
    return null;
  }

  touch(canvasId: string): void {
    const config = this.config(canvasId);
    if (!config) return;
    this.save(canvasId, { ...config, last_used_at: Date.now() });
  }

  log(canvasId: string, entry: Omit<BridgeLogEntry, "id" | "at">): void {
    this.db
      .insert(bridgeCalls)
      .values({ id: crypto.randomUUID(), canvas_id: canvasId, at: Date.now(), ...entry })
      .run();
  }

  entries(canvasId: string, limit = 20): BridgeLogEntry[] {
    return this.db
      .select()
      .from(bridgeCalls)
      .where(eq(bridgeCalls.canvas_id, canvasId))
      .orderBy(desc(bridgeCalls.at))
      .limit(limit)
      .all()
      .map((r) => ({ id: r.id, at: r.at, method: r.method, path: r.path, status: r.status, detail: r.detail }));
  }

  callCount(canvasId: string): number {
    const row = this.db.select({ n: sql<number>`count(*)` }).from(bridgeCalls).where(eq(bridgeCalls.canvas_id, canvasId)).get();
    return row?.n ?? 0;
  }

  workspaceTitle(canvasId: string): string {
    return this.db.select({ title: canvases.title }).from(canvases).where(eq(canvases.id, canvasId)).get()?.title ?? "";
  }
}
