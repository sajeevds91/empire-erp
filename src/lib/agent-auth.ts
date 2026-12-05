import { timingSafeEqual } from "node:crypto";

/**
 * The ElevenLabs agent's webhook tools send AGENT_SECRET in the
 * "x-agent-secret" header (stored as a secret in ElevenLabs). Without the
 * variable set, the agent endpoints are switched off.
 */
export function agentAuthorized(req: Request): { ok: true } | { ok: false; status: number; error: string } {
  const expected = process.env.AGENT_SECRET;
  if (!expected || expected.length < 24) {
    return { ok: false, status: 503, error: "Agent access is not set up (AGENT_SECRET)." };
  }
  const given =
    req.headers.get("x-agent-secret") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, status: 401, error: "Not authorised." };
  return { ok: true };
}
