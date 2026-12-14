import Link from "next/link";
import { Plus } from "lucide-react";
import { LeafMark } from "@/app/_ui/nav";
import { portalLogoutAction } from "@/app/actions/portal";
import { clearViewAction } from "@/app/actions/view";

const LINKS = [
  { href: "/portal", label: "Overview" },
  { href: "/portal/orders", label: "Orders" },
  { href: "/portal/shipments", label: "Shipments" },
  { href: "/portal/stock", label: "Stock" },
  { href: "/portal/invoices", label: "Invoices" },
];

function initials(name: string) {
  const w = name.replace(/\(.*\)/, "").trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? "") + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase() || "?";
}

/** The customer portal's frame: a white bar with the brand, five places to go, plan a container, and the buyer's account. */
export function PortalChrome({ company, person, current, children, preview = false }: { company: string; person: string; current: string; children: React.ReactNode; preview?: boolean }) {
  return (
    <div className="pt">
      <header className="pt-bar">
        <div className="pt-bar-in">
          <Link href="/portal" className="pt-brand" aria-label="Empire Kenya customer portal, overview">
            <span className="pt-mark">
              <LeafMark size={30} />
            </span>
            <span>
              <b>Empire Kenya</b>
              <small>Customer portal</small>
            </span>
          </Link>
          <nav aria-label="Portal" className="pt-nav">
            {LINKS.map((l) => (
              <Link key={l.href} href={l.href} aria-current={current === l.href ? "page" : undefined}>
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="pt-who">
            <Link className="pt-btn pri" href="/portal/plan" aria-current={current === "/portal/plan" ? "page" : undefined}>
              <Plus size={16} aria-hidden="true" />
              <span>Plan a container</span>
            </Link>
            <Link className="pt-avatar" href="/portal/account" title={`${person}, ${company}: your account`} aria-label="Your account" aria-current={current === "/portal/account" ? "page" : undefined}>
              {initials(person)}
            </Link>
            <form action={preview ? clearViewAction : portalLogoutAction}>
              <button className="pt-btn lite sm">{preview ? "Back to director" : "Sign out"}</button>
            </form>
          </div>
        </div>
      </header>
      {preview && (
        <div className="previewbar pt-previewbar" role="status">
          <span>
            Viewing the portal as <b>{company}</b> sees it. This is a read-only preview: orders and password changes are switched off.
          </span>
        </div>
      )}
      <main className="pt-main">{children}</main>
    </div>
  );
}
