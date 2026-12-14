import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { fmt, fmtKg } from "@/app/_ui/flash";
import { getOrder } from "@/services/orders";
import { BrandLogo } from "@/app/_ui/nav";

export async function generateMetadata({ params }: { params: Promise<{ id: string; piId: string }> }) {
  return { title: `Pro forma invoice ${(await params).piId}` };
}

export default async function PiPage({ params }: { params: Promise<{ id: string; piId: string }> }) {
  const { id, piId } = await params;
  await requireUser();
  const d = await getOrder(await getDb(), Number(id));
  const pi = d?.pis.find((p) => p.id === Number(piId));
  if (!d || !pi) notFound();
  return (
    <div className="card" style={{ maxWidth: 820 }}>
      <p className="noprint muted">Use your browser&apos;s print to save as PDF.</p>
      <div className="pi-head">
        <BrandLogo width={120} />
        <h1>Pro forma invoice {pi.piNo}</h1>
      </div>
      <p><strong>Empire Kenya E.P.Z. Ltd</strong><br />Mombasa, Kenya</p>
      <p>To: <strong>{d.customer.name}</strong>{d.customer.country ? `, ${d.customer.country}` : ""}<br />
        Date: {pi.createdAt.toISOString().slice(0, 10)}<br />Order: {d.order.orderNo}<br />Terms: {d.order.incoterm} {d.order.destination}<br />Payment: {d.customer.paymentTerms}</p>
      <table>
        <thead><tr><th>Description</th><th className="n">Packs</th><th className="n">Net kg</th><th className="n">Price/kg ({pi.currency})</th><th className="n">Amount</th></tr></thead>
        <tbody>
          {d.lines.map(({ line, blend, pack }) => (
            <tr key={line.id}><td>{blend.name} ({blend.code}), {pack.name}</td><td className="n">{line.units}</td><td className="n">{fmtKg(line.kg)}</td><td className="n">{fmt(line.pricePerKg, 3)}</td><td className="n">{fmt(line.kg * line.pricePerKg)}</td></tr>
          ))}
          <tr><td colSpan={2}><strong>Total</strong></td><td className="n"><strong>{fmtKg(d.totalKg)}</strong></td><td></td><td className="n"><strong>{pi.currency} {fmt(pi.total)}</strong></td></tr>
        </tbody>
      </table>
      <p className="muted">Pro forma only; not a tax invoice. Prices valid for 7 days.</p>
    </div>
  );
}
