import Link from "next/link";
import { requireSignedIn } from "@/lib/auth";
import { can, type Permission } from "@/lib/session-token";
import { pathAllowed } from "@/lib/role-paths";
import { logout } from "@/app/actions/auth";
import { Shell, type NavGroup } from "@/app/_ui/nav";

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
      { href: "/lots", label: "Auction and stock" },
      { href: "/lots/standards", label: "Stock by standard" },
      { href: "/procurement", label: "Packaging and POs" },
    ],
  },
  {
    title: "Make",
    items: [
      { href: "/blends", label: "Blends" },
      { href: "/production", label: "Production plan" },
      { href: "/production/actuals", label: "Plan vs actual" },
      { href: "/production/machines", label: "Machines and downtime" },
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

const ROLE_LABEL: Record<string, string> = { director: "Director", sales: "Sales", coordinator: "Coordinator", taster: "Taster", warehouse: "Warehouse", accounts: "Accounts" };

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const u = await requireSignedIn();
  const groups: NavGroup[] = NAV.map((g) => ({ title: g.title, items: g.items.filter((i) => (!i.perm || can(u.role, i.perm)) && pathAllowed(u.role, i.href)).map(({ href, label }) => ({ href, label })) })).filter(
    (g) => g.items.length,
  );
  return (
    <Shell
      groups={groups}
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
