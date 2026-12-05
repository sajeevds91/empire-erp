import Link from "next/link";
import { LeafMark } from "@/app/_ui/nav";
import { portalLogoutAction } from "@/app/actions/portal";

const LINKS = [
  { href: "/portal", label: "Overview" },
  { href: "/portal/plan", label: "Plan a container" },
  { href: "/portal/account", label: "Account" },
];

/** The customer portal's frame: who is signed in, three places to go, and sign out. */
export function PortalChrome({ company, person, current, children }: { company: string; person: string; current: string; children: React.ReactNode }) {
  return (
    <div className="pt">
      <header className="pt-bar">
        <div className="pt-brand">
          <LeafMark size={28} />
          <span>
            <b>{company}</b>
            <small>Customer portal, Empire Teas Kenya</small>
          </span>
        </div>
        <nav aria-label="Portal">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} aria-current={current === l.href ? "page" : undefined}>
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="pt-who">
          <span className="small">{person}</span>
          <form action={portalLogoutAction}>
            <button className="secondary small">Sign out</button>
          </form>
        </div>
      </header>
      <main className="pt-main">{children}</main>
    </div>
  );
}
