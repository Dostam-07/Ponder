import { z } from "zod";

/**
 * Local agent bridge (P2.5). Off by default, opt-in per workspace. A token grants
 * exactly the scopes it was created with and can be revoked instantly; every
 * authorised call is written to a per-workspace log.
 */

export const BridgeScope = z.enum(["read", "course_create"]);
export type BridgeScope = z.infer<typeof BridgeScope>;

export const BRIDGE_SCOPES: { scope: BridgeScope; label: string; detail: string }[] = [
  { scope: "read", label: "Read this workspace", detail: "Sources, courses, lessons and counts. Never another workspace." },
  { scope: "course_create", label: "Create courses", detail: "Add a reviewed course plan, optionally generate the lessons." },
];

export const BridgeConfigView = z.object({
  enabled: z.boolean(),
  workspace_id: z.string(),
  scopes: z.array(BridgeScope),
  /** First characters only; the full token is shown once when created. */
  token_prefix: z.string().nullable(),
  created_at: z.number().nullable(),
  last_used_at: z.number().nullable(),
  calls: z.number(),
});
export type BridgeConfigView = z.infer<typeof BridgeConfigView>;

export const BridgeEnableRequest = z.object({
  scopes: z.array(BridgeScope).min(1).max(2).default(["read", "course_create"]),
});
export type BridgeEnableRequest = z.infer<typeof BridgeEnableRequest>;

export const BridgeEnableResponse = z.object({
  token: z.string(),
  config: BridgeConfigView,
});
export type BridgeEnableResponse = z.infer<typeof BridgeEnableResponse>;

export const BridgeLogEntry = z.object({
  id: z.string(),
  at: z.number(),
  method: z.string(),
  path: z.string(),
  status: z.number(),
  detail: z.string().default(""),
});
export type BridgeLogEntry = z.infer<typeof BridgeLogEntry>;

export const BridgeLogResponse = z.object({ entries: z.array(BridgeLogEntry) });
export type BridgeLogResponse = z.infer<typeof BridgeLogResponse>;

export const BridgeWorkspace = z.object({
  id: z.string(),
  title: z.string(),
  sources: z.number(),
  courses: z.number(),
  answers: z.number(),
});
export type BridgeWorkspace = z.infer<typeof BridgeWorkspace>;

export const BridgeSource = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.string(),
  char_count: z.number(),
  summary: z.string(),
  concepts: z.array(z.string()),
  chunk_count: z.number(),
});
export type BridgeSource = z.infer<typeof BridgeSource>;

export const BridgeCourseRequest = z.object({
  plan: z.unknown(),
  source_id: z.string().uuid().nullable().default(null),
  /** Queue lesson generation after the course is created. */
  generate: z.boolean().default(false),
});
export type BridgeCourseRequest = z.infer<typeof BridgeCourseRequest>;
