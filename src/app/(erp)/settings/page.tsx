import { getDb } from "@/db/client";
import { packSizes } from "@/db/schema";
import { requireUser } from "@/lib/auth";
import { ROLES } from "@/lib/session-token";
import { Flash, fmt } from "@/app/_ui/flash";
import { getSetting } from "@/services/settings";
import { listUsers } from "@/services/users";
import { addUserAction, resetUserAction, saveCostSettingsAction, savePackAction, toggleUserAction } from "@/app/actions/erp";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const me = await requireUser("editSettings");
  const db = await getDb();
  const [cost, lc, buyers, packs, users] = await Promise.all([
    getSetting(db, "cost"),
    getSetting(db, "landedCost"),
    getSetting(db, "ourBuyers"),
    db.select().from(packSizes).orderBy(packSizes.productType, packSizes.netKg),
    listUsers(db),
  ]);
  return (
    <>
      <h1>Settings</h1>
      <Flash sp={sp} />
      <h2>Users and passwords</h2>
      <table>
        <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last sign-in</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td><td>{u.email}</td><td>{u.role}</td>
              <td>{u.active ? "active" : "switched off"}{u.mustChangePassword && <span className="badge warn"> must change password</span>}{u.lockedUntil && u.lockedUntil > new Date() && <span className="badge bad"> locked</span>}</td>
              <td>{u.lastLoginAt?.toISOString().slice(0, 16).replace("T", " ") ?? "never"}</td>
              <td className="inline" style={{ display: "flex", gap: 6 }}>
                <form action={resetUserAction}><input type="hidden" name="id" value={u.id} /><button className="secondary">Reset password</button></form>
                {u.id !== me.id && <form action={toggleUserAction}><input type="hidden" name="id" value={u.id} /><input type="hidden" name="active" value={u.active ? "0" : "1"} /><button className={u.active ? "danger" : "secondary"}>{u.active ? "Switch off" : "Switch on"}</button></form>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form action={addUserAction} className="inline card" style={{ marginTop: 10 }}>
        <label>Name<input name="name" required /></label>
        <label>Email<input name="email" type="email" required /></label>
        <label>Role<select name="role">{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>
        <button>Add user</button>
        <span className="muted">The ERP makes a one-time password; they choose their own at first sign-in.</span>
      </form>

      <h2>Costing rules</h2>
      <form action={saveCostSettingsAction} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <label>Overhead per kg<input name="overheadPerKg" defaultValue={cost.overheadPerKg} size={7} /></label>
          <label>Finance cost % of price<input name="financeCostPct" defaultValue={cost.financeCostPct} size={7} /></label>
          <label>Minimum margin %<input name="minMarginPct" defaultValue={cost.minMarginPct} size={7} /></label>
          <label>Freight per kg (CFR/CIF)<input name="freightPerKg" defaultValue={cost.freightPerKg} size={7} /></label>
          <label>Kg per container<input name="containerKg" defaultValue={cost.containerKg} size={7} /></label>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <label>TBK levy % of auction value<input name="levyPct" defaultValue={lc.levyPct} size={7} /></label>
          <label>Brokerage %<input name="brokeragePct" defaultValue={lc.brokeragePct} size={7} /></label>
          <label>Handling per kg<input name="handlingPerKg" defaultValue={lc.handlingPerKg} size={7} /></label>
        </div>
        <label>Our buyer names in the OKLO report, one per line<textarea name="ourBuyers" rows={3} defaultValue={buyers.join("\n")} /></label>
        <button style={{ alignSelf: "start" }}>Save</button>
      </form>

      <h2>Pack sizes</h2>
      <p className="muted">Sack sizes are placeholders until confirmed. Edit or add sizes here; orders pick from active packs.</p>
      <table>
        <thead><tr><th>Code</th><th>Name</th><th>Type</th><th className="n">Net kg</th><th className="n">Cost per pack</th><th>Active</th><th></th></tr></thead>
        <tbody>
          {packs.map((p) => (
            <tr key={p.id}>
              <td colSpan={7}>
                <form action={savePackAction} className="inline">
                  <input type="hidden" name="id" value={p.id} />
                  <input name="code" defaultValue={p.code} size={10} />
                  <input name="name" defaultValue={p.name} size={30} />
                  <select name="productType" defaultValue={p.productType}><option value="bulk">bulk</option><option value="teabag">teabag</option></select>
                  <input name="netKg" defaultValue={p.netKg} size={6} />
                  <input name="costPerUnit" defaultValue={p.costPerUnit} size={6} />
                  <input type="checkbox" name="active" defaultChecked={p.active} />
                  <button className="secondary">Save</button>
                  <span className="muted">{fmt(p.costPerUnit / p.netKg, 3)}/kg</span>
                </form>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form action={savePackAction} className="inline card" style={{ marginTop: 10 }}>
        <label>Code<input name="code" required size={10} /></label>
        <label>Name<input name="name" required /></label>
        <label>Type<select name="productType"><option value="bulk">bulk</option><option value="teabag">teabag</option></select></label>
        <label>Net kg<input name="netKg" required size={6} /></label>
        <label>Cost per pack<input name="costPerUnit" required size={6} /></label>
        <input type="hidden" name="active" value="on" />
        <button>Add pack</button>
      </form>
    </>
  );
}
