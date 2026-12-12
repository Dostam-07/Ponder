import { z } from "zod";

/**
 * Workspace agent (P1.7). The planner may only choose from this typed allowlist,
 * every action carries the real row ids it touches, and nothing executes until
 * the learner confirms the plan. Undo deletes only the rows the action created.
 */

export const AgentActionType = z.enum(["make_cards", "save_to_library"]);
export type AgentActionType = z.infer<typeof AgentActionType>;

export const AgentAction = z.object({
  id: z.string(),
  type: AgentActionType,
  /** short imperative label shown in the confirmation sheet */
  title: z.string().max(120),
  /** why the planner chose it, from the user's request */
  reason: z.string().max(300).default(""),
  node_id: z.string().uuid(),
  /** node title echoed for display only; execution re-reads the row */
  node_title: z.string().max(200).default(""),
});
export type AgentAction = z.infer<typeof AgentAction>;

export const AgentPlan = z.object({
  request: z.string().max(1000),
  actions: z.array(AgentAction).max(3),
  /** honest note when nothing matches, e.g. "Name a topic in this workspace" */
  note: z.string().max(300).default(""),
});
export type AgentPlan = z.infer<typeof AgentPlan>;

export const AgentResult = z.object({
  action_id: z.string(),
  type: AgentActionType,
  status: z.enum(["done", "failed", "undone"]),
  summary: z.string().max(300),
  /** row ids this action created, used by undo */
  created_ids: z.array(z.string()).max(50),
});
export type AgentResult = z.infer<typeof AgentResult>;

export const AgentLogEntry = z.object({
  id: z.string(),
  canvas_id: z.string().uuid(),
  request: z.string(),
  actions: z.array(AgentAction),
  results: z.array(AgentResult),
  created_at: z.number(),
  undone_at: z.number().nullable().default(null),
});
export type AgentLogEntry = z.infer<typeof AgentLogEntry>;

export const AgentPlanRequest = z.object({
  request: z.string().min(2).max(1000),
});
export type AgentPlanRequest = z.infer<typeof AgentPlanRequest>;

export const AgentExecuteRequest = z.object({
  request: z.string().max(1000).default(""),
  actions: z.array(AgentAction).min(1).max(3),
});
export type AgentExecuteRequest = z.infer<typeof AgentExecuteRequest>;
