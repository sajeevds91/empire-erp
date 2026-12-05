import Link from "next/link";
import { requireSignedIn } from "@/lib/auth";
import { can, type Permission } from "@/lib/session-token";
import { pathAllowed, roleHome } from "@/lib/role-paths";
import { currentView } from "@/lib/view-server";
import { VIEWS, viewLabel } from "@/lib/views";
import { getDb } from "@/db/client";
import { customers } from "@/db/schema";
import { asc } from "drizzle-orm";
import { logout } from "@/app/actions/auth";
import { clearViewAction, setViewAction } from "@/app/actions/view";
import { Shell, type NavGroup } from "@/app/_ui/nav";
import { ViewSwitcher } from "@/app/_ui/view-switcher";

type Item = { href: string; label: string; perm?: Permission };

/** Sidebar grouped by the way tea moves through the business. */
const NAV: { title: string; items: Item[] }[] = [
  {
    title: "Company",
    items: [
      { href: "/", label: "Dashboard" },
      { href: "/directors", label: "Directors' P&L", perm: "viewDirectors" },
      { href: "/compliance", label: "Compliance" },
      { href: "/settings", label: "Settings", perm: "editSettings" },
    ],
  },
  {
    title: "Buy",
    items: [
      { href: "/buying", label: "Tea buying", perm: "requestPurchase" },
      { href: "/lots", label: "Auction and stock" },
      { href: "/lots/standards", label: "Stock by standard" },
      { href: "/procurement", label: "Packaging and POs" },
    ],
  },
  {
    title: "Warehouse",
    items: [
      { href: "/warehouse", label: "Racks and pallets", perm: "viewWarehouse" },
      { href: "/warehouse/counts", label: "Stock counts", perm: "viewWarehouse" },
      { href: "/warehouse/layout", label: "Rack layout", perm: "editSettings" },
    ],
  },
  {
    title: "Make",
    items: [
      { href: "/blends", label: "Blends" },
      { href: "/production", label: "Production plan" },
      { href: "/production/actuals", label: "Plan vs actual" },
      { href: "/production/machines", label: "Machines and downtime" },
      { href: "/quality", label: "Quality checks", perm: "recordQc" },
    ],
  },
  {
    title: "Sell",
    items: [
      { href: "/sales", label: "Sales team" },
      { href: "/leads", label: "Leads" },
      { href: "/customers", label: "Customers" },
      { href: "/applications", label: "Applications" },
      { href: "/samples", label: "Samples" },
      { href: "/orders", label: "Orders" },
      { href: "/follow-ups", label: "Follow-ups" },
    ],
  },
  {
    title: "Ship and get paid",
    items: [
      { href: "/shipments", label: "Shipments" },
      { href: "/finance", label: "Finance", perm: "viewFinance" },
      { href: "/finance/quickbooks", label: "QuickBooks", perm: "viewQuickBooks" },
    ],
  },
  {
    title: "People",
    items: [
      { href: "/people", label: "Staff", perm: "viewPeople" },
      { href: "/people/muster", label: "Daily muster", perm: "recordMuster" },
      { href: "/people/payroll", label: "Payroll", perm: "editPeople" },
    ],
  },
];

const ROLE_LABEL: Record<string, string> = {
  director: "Director",
  sales: "Sales",
  coordinator: "Coordinator",
  taster: "Taster",
  warehouse: "Warehouse",
  accounts: "Accounts",
  buyer: "Tea buyer",
  planner: "Planner",
  factory: "Factory",
  quality: "Quality",
};

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const u = await requireSignedIn();
  const view = (await currentView(u))!;
  // The menu follows the view; what each page allows still follows the user's own role.
  const role = view.kind === "role" ? view.role : u.role;
  const groups: NavGroup[] = NAV.map((g) => ({ title: g.title, items: g.items.filter((i) => (!i.perm || can(role, i.perm)) && pathAllowed(role, i.href)).map(({ href, label }) => ({ href, label })) })).filter(
    (g) => g.items.length,
  );
  const isDirector = u.role === "director";
  const custs = isDirector ? await (await getDb()).select({ id: customers.id, name: customers.name }).from(customers).orderBy(asc(customers.name)) : [];
  const current = view.kind === "customer" ? `customer:${view.customerId}` : view.role;
  return (
    <Shell
      groups={groups}
      home={roleHome(role)}
      switcher={isDirector ? <ViewSwitcher action={setViewAction} current={current} roles={VIEWS.filter((v) => v.role).map(({ value, label }) => ({ value, label }))} customers={custs} /> : undefined}
      banner={
        view.preview ? (
          <div className="previewbar" role="status">
            <span>
              Viewing as <b>{viewLabel(view)}</b>. You keep your own director rights; this changes what is shown, not what is allowed.
            </span>
            <form action={clearViewAction}>
              <button className="secondary small">Back to director</button>
            </form>
          </div>
        ) : undefined
      }
      top={
        <div className="who">
          <Link href="/account">{u.name}</Link>
          <span className="role">{ROLE_LABEL[u.role] ?? u.role}</span>
          <form action={logout}>
            <button className="secondary small">Sign out</button>
          </form>
        </div>
      }
    >
      {children}
    </Shell>
  );
}
