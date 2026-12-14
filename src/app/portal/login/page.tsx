import Link from "next/link";
import { redirect } from "next/navigation";
import { BrandLogo, LeafMark } from "@/app/_ui/nav";
import { currentCustomer } from "@/lib/portal-auth";
import { portalLoginAction } from "@/app/actions/portal";

export const metadata = { title: "Customer sign in", robots: { index: false } };

export default async function PortalLogin({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  if (await currentCustomer()) redirect("/portal");
  return (
    <div className="login-wrap">
      <aside className="login-art" aria-hidden="true">
        <div className="row" style={{ gap: 10 }}>
          <LeafMark />
          <strong style={{ color: "#fff" }}>Empire Kenya</strong>
        </div>
        <div>
          <h1>Your containers, your stock and your next order, in one place.</h1>
          <p style={{ maxWidth: "44ch" }}>See where every container is at sea, how long your tea will last, and plan the next one by the cubic metre.</p>
        </div>
        <p className="small">Customer portal</p>
      </aside>
      <main className="login">
        <BrandLogo width={150} />
        <h2>Customer sign in</h2>
        {sp.error && <div className="msg error">{sp.error}</div>}
        <form action={portalLoginAction}>
          <label>
            Email
            <input name="email" type="email" autoComplete="username" required autoFocus />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button>Sign in</button>
          <p className="small muted">
            New buyer? <Link href="/join">Apply for an account</Link>.
          </p>
        </form>
      </main>
    </div>
  );
}
