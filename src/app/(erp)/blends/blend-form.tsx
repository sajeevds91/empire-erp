import { saveBlendAction } from "@/app/actions/erp";

interface Props {
  standards: { id: number; code: string; name: string }[];
  blend?: { id: number; code: string; name: string; productType: string };
  components?: { standardId: number; percent: number }[];
}

/** Up to eight recipe lines; shares must add up to 100%. */
export function BlendForm({ standards, blend, components = [] }: Props) {
  const rows = Array.from({ length: Math.max(8, components.length) }, (_, i) => components[i]);
  return (
    <form action={saveBlendAction} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {blend && <input type="hidden" name="id" value={blend.id} />}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <label>Code<input name="code" defaultValue={blend?.code} required /></label>
        <label>Name<input name="name" defaultValue={blend?.name} required /></label>
        <label>Product<select name="productType" defaultValue={blend?.productType ?? "bulk"}><option value="bulk">Bulk</option><option value="teabag">Tea bags</option></select></label>
      </div>
      <table style={{ maxWidth: 520 }}>
        <thead><tr><th>Standard</th><th className="n">Share %</th></tr></thead>
        <tbody>
          {rows.map((c, i) => (
            <tr key={i}>
              <td>
                <select name="standardId" defaultValue={c?.standardId ?? ""}>
                  <option value="">–</option>
                  {standards.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
                </select>
              </td>
              <td className="n"><input name="percent" defaultValue={c?.percent ?? ""} size={6} inputMode="decimal" /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Saving a change to an approved blend makes a new version that needs the taster again.</p>
      <button style={{ alignSelf: "start" }}>Save blend</button>
    </form>
  );
}
