import { requireCustomer } from "@/lib/portal-auth";
import { Flash } from "@/app/_ui/flash";
import { portalPasswordAction } from "@/app/actions/portal";
import { PortalChrome } from "../chrome";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your account", robots: { index: false } };

export default async function PortalAccount({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const c = await requireCustomer({ allowPasswordChange: true });
  const first = c.user.mustChangePassword;
  return (
    <PortalChrome preview={c.preview} company={c.customer.name} person={c.user.name} current="/portal/account">
      <div className="pt-ph">
        <div className="grow">
          <h1>{first ? "Choose your password" : "Your account"}</h1>
          <div className="sub">{first ? "You signed in with a one-time password. Choose your own to open the portal." : `${c.user.name}, ${c.customer.name}`}</div>
        </div>
      </div>
      <Flash sp={sp} />
      <div className="pt-grid">
        <section className="panel">
          <h3>Change password</h3>
          <form action={portalPasswordAction} className="stack" style={{ maxWidth: 360 }}>
            <label>
              Current password
              <input name="current" type="password" autoComplete="current-password" required />
            </label>
            <label>
              New password, 10 characters or more
              <input name="next" type="password" autoComplete="new-password" minLength={10} required />
            </label>
            <label>
              New password again
              <input name="confirm" type="password" autoComplete="new-password" minLength={10} required />
            </label>
            <button>Save password</button>
          </form>
        </section>
        <section className="panel">
          <h3>Account details</h3>
          <dl className="pairs">
            <dt>Signed in as</dt>
            <dd>{c.user.email}</dd>
            <dt>Company</dt>
            <dd>{c.customer.name}</dd>
            <dt>Payment terms</dt>
            <dd>{c.customer.paymentTerms}</dd>
            <dt>Destination port</dt>
            <dd>{c.customer.destinationPort ?? "Not set"}</dd>
          </dl>
          <p className="small muted">To change these, ask your Empire contact.</p>
        </section>
      </div>
    </PortalChrome>
  );
}
