import { redirect } from "next/navigation";
import { getDb, usingTemporaryDatabase } from "@/db/client";
import { currentUser } from "@/lib/auth";
import { BrandLogo, LeafMark } from "@/app/_ui/nav";
import { countUsers, ensureBootstrapAdmin } from "@/services/users";
import { login } from "@/app/actions/auth";

export const metadata = { title: "Sign in" };

const STAGES = ["Bought at auction", "Tasted and passed", "Blended", "Packed", "Shipped"];

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  if (await currentUser()) redirect("/");
  const db = await getDb();
  await ensureBootstrapAdmin(db);
  const noUsers = (await countUsers(db)) === 0;
  return (
    <div className="login-wrap">
      <aside className="login-art" aria-hidden="true">
        <div className="row" style={{ gap: 10 }}>
          <LeafMark />
          <strong style={{ color: "#fff" }}>Empire Kenya</strong>
        </div>
        <div>
          <h1>Every kilo, from the Mombasa auction to the container.</h1>
          <ol className="login-flow">
            {STAGES.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
        <p className="small">Blending and export, Mombasa EPZ</p>
      </aside>
      <main className="login">
        <BrandLogo width={150} />
        <h2>Sign in</h2>
        {sp.error && <div className="msg error">{sp.error}</div>}
        {usingTemporaryDatabase() && (
          <div className="msg">This is a preview with demo data. Nothing you change is kept after the server restarts.</div>
        )}
        {noUsers ? (
          <p>
            No accounts exist yet. Set <code>ADMIN_EMAIL</code> and <code>ADMIN_PASSWORD</code> in the server environment and reload this page, or run <code>npm run db:seed</code> for the demo
            company. The first account is a director, who then adds everyone else under Settings.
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
      </main>
    </div>
  );
}
