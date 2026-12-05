import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { currentUser } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { listFollowUps } from "@/services/follow-ups";
import { listLots, stockSummary } from "@/services/lots";
import { listOrders } from "@/services/orders";
import { directorsView } from "@/services/pnl";

/** Read-only JSON for reports and other tools, for a signed-in user (same roles as the screens). */
export async function GET(req: Request, ctx: { params: Promise<{ resource: string }> }) {
  const u = await currentUser();
  if (!u) return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  const { resource } = await ctx.params;
  const db = await getDb();
  switch (resource) {
    case "orders":
      return NextResponse.json(await listOrders(db, { openOnly: new URL(req.url).searchParams.get("all") !== "1" }));
    case "lots":
      return NextResponse.json(await listLots(db, { inStockOnly: true }));
    case "stock":
      return NextResponse.json(await stockSummary(db));
    case "follow-ups":
      return NextResponse.json(await listFollowUps(db));
    case "directors":
      if (!can(u.role, "viewDirectors")) return NextResponse.json({ error: "Directors only." }, { status: 403 });
      return NextResponse.json(await directorsView(db, new URL(req.url).searchParams.get("period") ?? undefined));
    default:
      return NextResponse.json({ error: "Unknown resource." }, { status: 404 });
  }
}
