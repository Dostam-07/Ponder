import type { AgentAction, AgentActionType, AgentPlan } from "@canvas-learn/shared";

export interface AgentNodeRef {
  id: string;
  title: string;
}

const ALLOWED: AgentActionType[] = ["make_cards", "save_to_library"];

export const AGENT_SYSTEM = `You plan small, safe study actions in one workspace.
Output ONLY JSON: {"actions":[{"type":"make_cards"|"save_to_library","node_id":"<id from the list>","reason":"<why, max 20 words>"}],"note":"<optional short note>"}
Rules:
- Use only node ids from the provided list. Never invent an id or a topic.
- At most 3 actions, and never two actions of the same type for the same node.
- make_cards turns one answer into a review card. save_to_library saves one answer to the library.
- If the request does not clearly match an available node, return {"actions":[],"note":"<what is missing>"}.
- Do not promise actions outside this list.`;

export function agentPrompt(request: string, nodes: AgentNodeRef[]): string {
  const list = nodes
    .slice(0, 40)
    .map((n) => `- ${n.id} | ${n.title.slice(0, 120)}`)
    .join("\n");
  return `Learner request:\n"""${request.slice(0, 800)}"""\n\nCompleted answers in this workspace (id | title):\n${list || "(none)"}`;
}

/**
 * Validate a model-proposed plan against the workspace. Unknown ids, unsupported
 * types and duplicate pairs are dropped; the learner then confirms what remains.
 */
export function normalizeAgentActions(
  raw: unknown,
  nodes: AgentNodeRef[],
  request: string,
): AgentPlan {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const actions: AgentAction[] = [];
  const list = Array.isArray((raw as { actions?: unknown })?.actions) ? ((raw as { actions: unknown[] }).actions ?? []) : [];

  for (const item of list) {
    if (actions.length >= 3) break;
    const type = (item as { type?: unknown })?.type;
    const nodeId = (item as { node_id?: unknown })?.node_id;
    if (typeof type !== "string" || !ALLOWED.includes(type as AgentActionType)) continue;
    if (typeof nodeId !== "string" || !byId.has(nodeId)) continue;
    const key = `${type}:${nodeId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const node = byId.get(nodeId)!;
    const reason = (item as { reason?: unknown })?.reason;
    actions.push({
      id: crypto.randomUUID(),
      type: type as AgentActionType,
      title: type === "make_cards" ? `Make a review card from "${node.title.slice(0, 80)}"` : `Save "${node.title.slice(0, 80)}" to the library`,
      reason: typeof reason === "string" ? reason.slice(0, 300) : "",
      node_id: node.id,
      node_title: node.title.slice(0, 200),
    });
  }

  const noteRaw = (raw as { note?: unknown })?.note;
  const note = actions.length === 0 ? (typeof noteRaw === "string" && noteRaw.trim() ? noteRaw.slice(0, 300) : "Name an answer in this workspace, or ask to make a card or save one to the library.") : "";
  return { request: request.slice(0, 1000), actions, note };
}
