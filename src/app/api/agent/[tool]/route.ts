import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db/client";
import { agentAuthorized, toolAllowed } from "@/lib/agent-auth";
import {
  agentCatalog,
  agentCustomerSummary,
  agentDueCalls,
  agentLogFollowUp,
  agentOrderStatus,
  agentPlaceOrder,
  findAgentCustomer,
} from "@/services/agent";
import { kenyaCompanyId } from "@/services/company";
import { applicantView, getApplicationByToken, recordQualification } from "@/services/applications";

/**
 * Webhook tools for the ElevenLabs agent. Each tool is POST /api/agent/<tool>
 * with a JSON body, and the "x-agent-secret" header. Answers are short JSON the
 * agent can read out. Errors come back as { error } with a sentence the agent
 * can say to the customer.
 */

const who = {
  customer_token: z.string().min(10).optional(),
  caller_phone: z.string().optional(),
};

const item = z.object({
  blend_code: z.string().min(1),
  pack_code: z.string().optional(),
  units: z.number().positive().optional(),
  kg: z.number().positive().optional(),
  target_price_per_kg: z.number().positive().optional(),
  note: z.string().max(300).optional(),
});

const schemas = {
  catalog: z.object({}).passthrough(),
  customer: z.object(who),
  "place-order": z.object({
    ...who,
    items: z.array(item).min(1).max(20),
    incoterm: z.enum(["EXW", "FOB", "CFR", "CIF"]).optional(),
    destination: z.string().max(120).optional(),
    ship_by: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    notes: z.string().max(1000).optional(),
  }),
  "order-status": z.object({ ...who, order_no: z.string().min(3) }),
  "log-follow-up": z.object({
    ...who,
    follow_up_id: z.number().int().optional(),
    order_no: z.string().optional(),
    outcome: z.string().min(2).max(1000),
    next_in_days: z.number().int().min(0).max(60).optional(),
    next_reason: z.string().max(300).optional(),
    needs_person: z.boolean().optional(),
  }),
  "due-calls": z.object({}).passthrough(),
  // New buyers who applied on /join and are waiting for review: no account, no prices.
  applicant: z.object({ application_token: z.string().min(10) }),
  "qualify-applicant": z.object({
    application_token: z.string().min(10),
    annual_volume_kg: z.number().nonnegative().max(100_000_000).optional(),
    destination_port: z.string().max(120).optional(),
    buying_timeline: z.string().max(300).optional(),
    current_supplier: z.string().max(300).optional(),
    products: z.string().max(500).optional(),
    pack_sizes: z.string().max(300).optional(),
    notes: z.string().max(1000).optional(),
  }),
} as const;

type Tool = keyof typeof schemas;

export async function POST(req: Request, ctx: { params: Promise<{ tool: string }> }) {
  const auth = agentAuthorized(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
  const { tool } = await ctx.params;
  if (!(tool in schemas)) return NextResponse.json({ error: "Unknown tool." }, { status: 404 });
  if (!toolAllowed(auth.scope, tool)) return NextResponse.json({ error: "I can only help with your application here." }, { status: 403 });
  let body: unknown = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  const parsed = schemas[tool as Tool].safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Some details are missing or unclear.", issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  }
  const db = await getDb();
  const p = parsed.data as Record<string, unknown>;

  try {
    if (tool === "catalog") return NextResponse.json(await agentCatalog(db));
    if (tool === "due-calls") return NextResponse.json({ calls: await agentDueCalls(db) });
    if (tool === "applicant" || tool === "qualify-applicant") {
      const a = await getApplicationByToken(db, p.application_token as string);
      if (!a) return NextResponse.json({ error: "I can't find that application. Please use the link from your application page." }, { status: 404 });
      // A held application answers exactly like a pending one.
      const status = a.status === "held" ? "pending" : a.status;
      if (tool === "applicant") return NextResponse.json(applicantView(a));
      if (status !== "pending") return NextResponse.json({ error: "This application has already been decided, so I can't add to it." }, { status: 409 });
      const answers = Object.fromEntries(Object.entries(p).filter(([k, v]) => k !== "application_token" && v !== undefined));
      if (!Object.keys(answers).length) return NextResponse.json({ error: "Tell me at least one answer to save." }, { status: 400 });
      await recordQualification(db, a.token, answers);
      return NextResponse.json({ saved: Object.keys(answers), message: "Thank you, I've added that to your application for the sales team." });
    }

    const customer = await findAgentCustomer(db, { token: p.customer_token as string | undefined, phone: p.caller_phone as string | undefined });
    if (!customer) {
      return NextResponse.json({ error: "I can't find your account. Please use your ordering link, or I'll ask the sales team to call you back." }, { status: 404 });
    }
    switch (tool) {
      case "customer":
        return NextResponse.json(await agentCustomerSummary(db, customer.id));
      case "place-order": {
        const items = (p.items as z.infer<typeof item>[]).map((i) => ({
          blendCode: i.blend_code,
          packCode: i.pack_code,
          units: i.units,
          kg: i.kg,
          targetPricePerKg: i.target_price_per_kg,
          note: i.note,
        }));
        const r = await agentPlaceOrder(
          db,
          customer.id,
          { items, incoterm: p.incoterm as never, destination: p.destination as string | undefined, shipBy: p.ship_by as string | undefined, notes: p.notes as string | undefined },
          await kenyaCompanyId(db),
        );
        return NextResponse.json(r);
      }
      case "order-status": {
        const r = await agentOrderStatus(db, customer.id, p.order_no as string);
        return r ? NextResponse.json(r) : NextResponse.json({ error: "I can't find that order on your account." }, { status: 404 });
      }
      case "log-follow-up":
        return NextResponse.json(
          await agentLogFollowUp(db, customer.id, {
            followUpId: p.follow_up_id as number | undefined,
            orderNo: p.order_no as string | undefined,
            outcome: p.outcome as string,
            nextInDays: p.next_in_days as number | undefined,
            nextReason: p.next_reason as string | undefined,
            needsPerson: p.needs_person as boolean | undefined,
          }),
        );
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Something went wrong." }, { status: 422 });
  }
  return NextResponse.json({ error: "Unknown tool." }, { status: 404 });
}
