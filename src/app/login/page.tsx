import { redirect } from "next/navigation";
import { getDb, usingTemporaryDatabase } from "@/db/client";
import { currentUser } from "@/lib/auth";
import { countUsers, ensureBootstrapAdmin } from "@/services/users";
import { login } from "@/app/actions/auth";

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  if (await currentUser()) redirect("/");
  const db = await getDb();
  await ensureBootstrapAdmin(db);
  const noUsers = (await countUsers(db)) === 0;
  return (
    <div className="login card">
      <h1>Empire Kenya ERP</h1>
      {sp.error && <div className="msg error">{sp.error}</div>}
      {usingTemporaryDatabase() && (
        <div className="msg error">
          Preview only: no DATABASE_URL is set, so data is kept in temporary storage and is lost when the server restarts.
        </div>
      )}
      {noUsers ? (
        <p>
          No accounts exist yet. Set <code>ADMIN_EMAIL</code> and <code>ADMIN_PASSWORD</code> in the server
          environment and reload this page, or run <code>npm run db:seed</code> for the demo data. The first account is a
          director, who then adds everyone else under Settings.
        </p>
      ) : (
        <form action={login}>
          <input type="hidden" name="next" value={sp.next ?? ""} />
          <label>
            Email
            <input name="email" type="email" autoComplete="username" required autoFocus />
          </label>
          <label>
            Password
            <input name="password" type="password" autoComplete="current-password" required />
          </label>
          <button>Sign in</button>
        </form>
      )}
    </div>
  );
}
