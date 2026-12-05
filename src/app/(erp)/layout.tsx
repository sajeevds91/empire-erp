import Link from "next/link";
import { requireSignedIn } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { logout } from "@/app/actions/auth";

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const u = await requireSignedIn();
  return (
    <>
      <header className="top">
        <span className="brand">Empire Kenya ERP</span>
        <Link href="/">Dashboard</Link>
        {can(u.role, "viewDirectors") && <Link href="/directors">Directors</Link>}
        <Link href="/orders">Orders</Link>
        <Link href="/follow-ups">Follow-ups</Link>
        <Link href="/lots">Stock</Link>
        <Link href="/blends">Blends</Link>
        <Link href="/customers">Customers</Link>
        <Link href="/samples">Samples</Link>
        {can(u.role, "editSettings") && <Link href="/settings">Settings</Link>}
        <span className="me">
          <Link href="/account">{u.name}</Link> ({u.role}) ·{" "}
          <form action={logout} style={{ display: "inline" }}>
            <button className="secondary" style={{ padding: "2px 8px" }}>Sign out</button>
          </form>
        </span>
      </header>
      <main>{children}</main>
    </>
  );
}
