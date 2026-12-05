import { requireSignedIn } from "@/lib/auth";
import { updatePassword } from "@/app/actions/auth";
import { Flash } from "@/app/_ui/flash";
import { PageHead, Panel, Pill } from "@/app/_ui/ui";

export const metadata = { title: "Your account" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireSignedIn();
  return (
    <>
      <PageHead
        title="Your account"
        lede={
          <>
            {u.name}, {u.email} <Pill tone="leaf">{u.role}</Pill>
          </>
        }
      />
      <Flash sp={sp} />
      {(sp.first || u.mustChangePassword) && <div className="msg error">Choose your own password before you continue.</div>}
      <Panel title="Change your password" className="narrow">
        <form action={updatePassword} className="stack" style={{ maxWidth: 380 }}>
          <label>
            Current password
            <input name="current" type="password" autoComplete="current-password" required />
          </label>
          <label>
            New password, at least 10 characters
            <input name="next" type="password" autoComplete="new-password" minLength={10} required />
          </label>
          <label>
            New password again
            <input name="confirm" type="password" autoComplete="new-password" minLength={10} required />
          </label>
          <div>
            <button>Change password</button>
          </div>
        </form>
      </Panel>
    </>
  );
}
