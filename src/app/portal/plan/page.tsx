import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { packSizes } from "@/db/schema";
import { requireCustomer } from "@/lib/portal-auth";
import { Flash } from "@/app/_ui/flash";
import { agentCatalog } from "@/services/agent";
import { PortalChrome } from "../chrome";
import { Planner, type PlannerPack } from "./planner";

export const dynamic = "force-dynamic";
export const metadata = { title: "Plan a container", robots: { index: false } };

/** Build an order by the container: pick teas and packs, watch the box fill, send it as an enquiry. No prices here: sales confirms them. */
export default async function PlanPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const c = await requireCustomer();
  const db = await getDb();
  const catalog = await agentCatalog(db);
  const rows = await db.select().from(packSizes).where(eq(packSizes.active, true));
  const packs: PlannerPack[] = catalog.packs
    .map((p) => {
      const r = rows.find((x) => x.code === p.code)!;
      return { code: p.code, name: p.name, productType: p.productType, netKg: p.netKg, cbmPerUnit: r.cbmPerUnit, grossKg: r.grossKg ?? p.netKg * 1.01 };
    })
    .filter((p) => p.cbmPerUnit > 0);
  return (
    <PortalChrome preview={c.preview} company={c.customer.name} person={c.user.name} current="/portal/plan">
      <div className="pt-ph">
        <div className="grow">
          <h1>Plan a container</h1>
          <div className="sub">
            Choose your teas and packs and watch the container fill. When it looks right, send it to us as an enquiry: our sales team prices it and sends you a pro forma invoice.
          </div>
        </div>
      </div>
      <Flash sp={sp} />
      <Planner blends={catalog.blends} packs={packs} port={c.customer.destinationPort} />
    </PortalChrome>
  );
}
