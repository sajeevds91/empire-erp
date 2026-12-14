import Link from "next/link";
import { BrandLogo, LeafMark } from "@/app/_ui/nav";
import { applyAction } from "@/app/actions/portal";

export const metadata = { title: "Open a buyer account", robots: { index: false } };

/** The public sign-up for new buyers. Every application is reviewed by sales before an account opens. */
export default async function JoinPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  return (
    <div className="login-wrap">
      <aside className="login-art" aria-hidden="true">
        <div className="row" style={{ gap: 10 }}>
          <LeafMark />
          <strong style={{ color: "#fff" }}>Empire Kenya</strong>
        </div>
        <div>
          <h1>Kenyan tea, blended to your standard and shipped by the container.</h1>
          <p style={{ maxWidth: "46ch" }}>
            Tell us who you are and what you buy. Our sales team reviews every new buyer, usually within two working days, and then opens your account on the customer portal.
          </p>
        </div>
        <p className="small">Blending and export, Mombasa EPZ</p>
      </aside>
      <main className="login join">
        <BrandLogo width={150} />
        <h2>Open a buyer account</h2>
        {sp.error && <div className="msg error">{sp.error}</div>}
        <form action={applyAction}>
          <label>
            Company name
            <input name="company" required minLength={2} maxLength={160} autoComplete="organization" />
          </label>
          <label>
            Your name
            <input name="contact" required minLength={2} maxLength={120} autoComplete="name" />
          </label>
          <div className="join-pair">
            <label>
              Country
              <input name="country" maxLength={80} autoComplete="country-name" />
            </label>
            <label>
              Phone
              <input name="phone" type="tel" maxLength={40} autoComplete="tel" />
            </label>
          </div>
          <label>
            Work email
            <input name="email" type="email" required autoComplete="email" />
          </label>
          <label>
            Tea you expect to buy a month, in kg
            <input name="kgMonth" inputMode="numeric" placeholder="For example 18000" />
          </label>
          <label>
            What you buy
            <textarea name="products" rows={3} maxLength={1000} placeholder="Grades or blends, pack sizes, destination port" />
          </label>
          <button>Send application</button>
          <p className="small muted">
            Already a customer? <Link href="/portal/login">Sign in to the portal</Link>.
          </p>
        </form>
      </main>
    </div>
  );
}
