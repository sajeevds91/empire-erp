import { timingSafeEqual } from "node:crypto";

/*
 * The ElevenLabs agents' webhook tools send a secret in the "x-agent-secret"
 * header (stored as a secret in ElevenLabs). There are two agents:
 *
 * - the customer agent, with AGENT_SECRET, which may use every tool;
 * - the applicant agent on the public /join page, with AGENT_APPLICANT_SECRET,
 *   which may only use the applicant tools. Anyone on the internet can talk
 *   to it, so it must never reach a customer's account, whatever it is told.
 *
 * Without AGENT_SECRET the agent endpoints are switched off.
 */

export type AgentScope = "full" | "applicant";

const APPLICANT_TOOLS = new Set(["applicant", "qualify-applicant"]);

export function toolAllowed(scope: AgentScope, tool: string): boolean {
  return scope === "full" || APPLICANT_TOOLS.has(tool);
}

function same(given: string, expected: string | undefined) {
  if (!expected || expected.length < 24) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function agentAuthorized(req: Request): { ok: true; scope: AgentScope } | { ok: false; status: number; error: string } {
  const expected = process.env.AGENT_SECRET;
  if (!expected || expected.length < 24) {
    return { ok: false, status: 503, error: "Agent access is not set up (AGENT_SECRET)." };
  }
  const given =
    req.headers.get("x-agent-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (same(given, expected)) return { ok: true, scope: "full" };
  if (same(given, process.env.AGENT_APPLICANT_SECRET)) return { ok: true, scope: "applicant" };
  return { ok: false, status: 401, error: "Not authorised." };
}
