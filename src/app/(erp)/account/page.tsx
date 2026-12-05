import { requireSignedIn } from "@/lib/auth";
import { updatePassword } from "@/app/actions/auth";
import { Flash } from "@/app/_ui/flash";

export default async function AccountPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requireSignedIn();
  return (
    <>
      <h1>Your account</h1>
      <Flash sp={sp} />
      {(sp.first || u.mustChangePassword) && (
        <div className="msg error">Choose your own password before you continue.</div>
      )}
      <div className="card" style={{ maxWidth: 420 }}>
        <p>
          {u.name} · {u.email} · {u.role}
        </p>
        <form action={updatePassword} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <label>
            Current password
            <input name="current" type="password" autoComplete="current-password" required />
          </label>
          <label>
            New password (at least 10 characters)
            <input name="next" type="password" autoComplete="new-password" minLength={10} required />
          </label>
          <label>
            New password again
            <input name="confirm" type="password" autoComplete="new-password" minLength={10} required />
          </label>
          <button>Change password</button>
        </form>
      </div>
    </>
  );
}
