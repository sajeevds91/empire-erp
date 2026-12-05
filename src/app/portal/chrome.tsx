import Link from "next/link";
import { LeafMark } from "@/app/_ui/nav";
import { portalLogoutAction } from "@/app/actions/portal";
import { clearViewAction } from "@/app/actions/view";

const LINKS = [
  { href: "/portal", label: "Overview" },
  { href: "/portal/plan", label: "Plan a container" },
  { href: "/portal/account", label: "Account" },
];

/** The customer portal's frame: who is signed in, three places to go, and sign out. */
export function PortalChrome({ company, person, current, children, preview = false }: { company: string; person: string; current: string; children: React.ReactNode; preview?: boolean }) {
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
          <form action={preview ? clearViewAction : portalLogoutAction}>
            <button className="secondary small">{preview ? "Back to director" : "Sign out"}</button>
          </form>
        </div>
      </header>
      <main className="pt-main">
        {preview && (
          <div className="previewbar" role="status">
            <span>
              Viewing the portal as <b>{company}</b> sees it. This is a read-only preview: orders and password changes are switched off.
            </span>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
