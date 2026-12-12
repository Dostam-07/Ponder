import { eq } from "drizzle-orm";
import type { AgentLogEntry } from "@canvas-learn/shared";
import { appState } from "./schema.js";
import type { Db } from "./client.js";

/**
 * Execution log for the workspace agent. Stored in app_state so it is exported
 * and backed up with the workspace, and never shared across canvases.
 */
export class AgentRepo {
  constructor(private db: Db) {}

  private key(canvasId: string): string {
    return `agent_log:${canvasId}`;
  }

  list(canvasId: string): AgentLogEntry[] {
    const row = this.db.select().from(appState).where(eq(appState.key, this.key(canvasId))).get();
    if (!row) return [];
    try {
      const parsed = JSON.parse(row.value) as AgentLogEntry[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  save(canvasId: string, entries: AgentLogEntry[]): void {
    const trimmed = entries.slice(0, 20);
    this.db
      .insert(appState)
      .values({ key: this.key(canvasId), value: JSON.stringify(trimmed) })
      .onConflictDoUpdate({ target: appState.key, set: { value: JSON.stringify(trimmed) } })
      .run();
  }

  append(canvasId: string, entry: AgentLogEntry): AgentLogEntry {
    const entries = this.list(canvasId).filter((e) => e.id !== entry.id);
    this.save(canvasId, [entry, ...entries]);
    return entry;
  }

  update(canvasId: string, entryId: string, patch: (entry: AgentLogEntry) => AgentLogEntry): AgentLogEntry | null {
    const entries = this.list(canvasId);
    const at = entries.findIndex((e) => e.id === entryId);
    if (at < 0) return null;
    entries[at] = patch(entries[at]!);
    this.save(canvasId, entries);
    return entries[at]!;
  }
}
