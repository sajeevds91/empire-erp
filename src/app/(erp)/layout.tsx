import Link from "next/link";
import { LogOut } from "lucide-react";
import { requireSignedIn } from "@/lib/auth";
import { can } from "@/lib/session-token";
import { logout } from "@/app/actions/auth";
import { Rail, ThemeToggle, type NavItem } from "@/app/_ui/nav";

export default async function ErpLayout({ children }: { children: React.ReactNode }) {
  const u = await requireSignedIn();
  const items: NavItem[] = [
    { href: "/", label: "Dashboard", icon: "dashboard" },
    ...(can(u.role, "viewDirectors") ? [{ href: "/directors", label: "Directors", icon: "directors" } as NavItem] : []),
    { href: "/orders", label: "Orders", icon: "orders" },
    { href: "/follow-ups", label: "Follow-ups", icon: "followUps" },
    { href: "/lots", label: "Stock", icon: "stock" },
    { href: "/blends", label: "Blends", icon: "blends" },
    { href: "/customers", label: "Customers", icon: "customers" },
    { href: "/samples", label: "Samples", icon: "samples" },
    ...(can(u.role, "editSettings") ? [{ href: "/settings", label: "Settings", icon: "settings" } as NavItem] : []),
  ];
  const initials = u.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  return (
    <div className="shell">
      <Rail items={items} />
      <div className="stage">
        <header className="topbar">
          <span className="title">Empire Kenya ERP<small>Empire Kenya E.P.Z. Ltd</small></span>
          <ThemeToggle />
          <Link href="/account" className="pill"><span className="avatar" aria-hidden>{initials}</span>{u.name}<span className="muted">{u.role}</span></Link>
          <form action={logout}>
            <button className="pill icon" aria-label="Sign out" title="Sign out"><LogOut size={18} aria-hidden /></button>
          </form>
        </header>
        <main>{children}</main>
      </div>
    </div>
  );
}
