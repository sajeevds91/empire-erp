import Link from "next/link";
import { shortDate } from "@/domain/dates";

export { shortDate };

/* ---------- number formats ---------- */

const nf = (d: number) => new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const num = (n: number | null | undefined, d = 0) => (n === null || n === undefined || !Number.isFinite(n) ? "–" : nf(d).format(n));
export const usd = (n: number | null | undefined, d = 0) => (n === null || n === undefined || !Number.isFinite(n) ? "–" : `${n < 0 ? "-" : ""}$${nf(d).format(Math.abs(n))}`);
export const kes = (n: number | null | undefined, d = 0) => (n === null || n === undefined || !Number.isFinite(n) ? "–" : `KES ${nf(d).format(n)}`);
export const money = (n: number | null | undefined, currency = "USD", d = 0) => (currency === "USD" ? usd(n, d) : currency === "KES" ? kes(n, d) : `${currency} ${num(n, d)}`);
export const kg = (n: number | null | undefined) => (n === null || n === undefined ? "–" : `${num(n)} kg`);
/** 12,400 kg reads as 12.4 t when space is short. */
export const tonnes = (n: number) => (Math.abs(n) >= 10_000 ? `${num(n / 1000, 1)} t` : `${num(n)} kg`);
export const pct = (n: number | null | undefined, d = 0) => (n === null || n === undefined || !Number.isFinite(n) ? "–" : `${nf(d).format(n)}%`);

/* ---------- page furniture ---------- */

export function PageHead({ title, lede, actions }: { title: string; lede?: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h1>{title}</h1>
        {lede && <p className="lede">{lede}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function Panel({
  title,
  more,
  className = "",
  children,
  flush,
  sub,
  actions,
}: {
  title?: React.ReactNode;
  /** A line under the title: units, period, source. */
  sub?: React.ReactNode;
  /** Small items at the right of the head, such as a "Sample" pill. */
  actions?: React.ReactNode;
  more?: { href: string; label: string };
  className?: string;
  children: React.ReactNode;
  flush?: boolean;
}) {
  return (
    <section className={`panel ${flush ? "flush" : ""} ${className}`}>
      {(title || more || actions) && (
        <div className="panel-head">
          {title && <h3>{title}</h3>}
          {actions}
          {more && (
            <Link className="more" href={more.href}>
              {more.label}
            </Link>
          )}
        </div>
      )}
      {sub && <p className="panel-sub">{sub}</p>}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "bad" | "warn" }) {
  return (
    <div className={`stat ${tone ?? ""}`}>
      <div className="l">{label}</div>
      <div className="v">{value}</div>
      {sub && <div className="s">{sub}</div>}
    </div>
  );
}

export type Tone = "good" | "warn" | "bad" | "info" | "leaf" | "liquor" | "";

export function Pill({ tone = "", children }: { tone?: Tone; children: React.ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Table({ children }: { children: React.ReactNode }) {
  return (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  );
}

export function Tabs({ tabs, current }: { tabs: { href: string; label: string; key: string }[]; current: string }) {
  return (
    <nav className="tabs" aria-label="Sections">
      {tabs.map((t) => (
        <Link key={t.key} href={t.href} aria-current={t.key === current ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** A labelled meter; tone follows the value (over 90% warn, over 100% bad). */
export function Meter({ name, value, max = 100, label, sub, href }: { name: React.ReactNode; value: number; max?: number; label?: string; sub?: React.ReactNode; href?: string }) {
  const p = max > 0 ? (value / max) * 100 : 0;
  const tone = p > 100 ? "bad" : p > 90 ? "warn" : "";
  return (
    <div className={`meter ${tone}`}>
      <span className="name">{href ? <Link href={href}>{name}</Link> : name}</span>
      <span className="track" role="meter" aria-valuenow={Math.round(p)} aria-valuemin={0} aria-valuemax={100} aria-label={typeof name === "string" ? name : undefined}>
        <span className="fill" style={{ width: `${Math.min(100, Math.max(0, p))}%`, display: "block" }} />
      </span>
      <span className="pct">{label ?? pct(p)}</span>
      {sub && <span className="sub">{sub}</span>}
    </div>
  );
}

/** Progress through a fixed flow, e.g. order or shipment stages. */
export function Steps({ steps, current }: { steps: { key: string; label: string }[]; current: string }) {
  const at = steps.findIndex((s) => s.key === current);
  return (
    <ol className="steps">
      {steps.map((s, i) => (
        <li key={s.key} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}>
          {s.label}
        </li>
      ))}
    </ol>
  );
}

/* ---------- status tones ---------- */

export const ORDER_TONE: Record<string, Tone> = {
  enquiry: "",
  confirmed: "info",
  pi_issued: "info",
  allocated: "leaf",
  in_production: "liquor",
  packed: "good",
  shipped: "good",
  closed: "",
  cancelled: "bad",
};
export const SHIPMENT_TONE: Record<string, Tone> = { planned: "", booked: "info", loaded: "leaf", shipped: "liquor", arrived: "good" };
export const SHOP_TONE: Record<string, Tone> = { planned: "info", released: "leaf", running: "liquor", done: "good" };
export const SHIP_TONE_SAFE = (s: string): Tone => SHIPMENT_TONE[s] ?? "";
