/** The monthly compliance calendar. Due days are the usual Kenyan deadlines; confirm with the accountant. */

export interface ComplianceTemplate {
  code: string;
  title: string;
  authority: string;
  /** Day of the month after the period (e.g. PAYE for November is due 9 December). */
  dueDayNextMonth: number;
}

export const MONTHLY_COMPLIANCE: ComplianceTemplate[] = [
  { code: "etims", title: "eTIMS: every customer invoice transmitted, supplier invoices validated", authority: "KRA", dueDayNextMonth: 5 },
  { code: "paye", title: "PAYE return and payment", authority: "KRA", dueDayNextMonth: 9 },
  { code: "nssf", title: "NSSF contributions", authority: "NSSF", dueDayNextMonth: 9 },
  { code: "shif", title: "SHIF contributions", authority: "SHA", dueDayNextMonth: 9 },
  { code: "housing_levy", title: "Affordable housing levy", authority: "KRA", dueDayNextMonth: 9 },
  { code: "tbk_levy", title: "Tea Board export levy return", authority: "Tea Board of Kenya", dueDayNextMonth: 10 },
  { code: "epza_return", title: "EPZA monthly return", authority: "EPZA", dueDayNextMonth: 15 },
  { code: "vat", title: "VAT return (exports zero-rated)", authority: "KRA", dueDayNextMonth: 20 },
];

export interface LicenceRenewal {
  code: string;
  title: string;
  authority: string;
  /** Renewal date, YYYY-MM-DD. */
  dueOn: string;
}

export const DEFAULT_LICENCES: LicenceRenewal[] = [
  { code: "licence_tbk", title: "Tea Board dealer, blender and packer licence renewal", authority: "Tea Board of Kenya", dueOn: "2027-06-30" },
  { code: "licence_epz", title: "EPZ enterprise licence renewal", authority: "EPZA", dueOn: "2026-12-31" },
  { code: "licence_kephis", title: "KEPHIS exporter registration renewal", authority: "KEPHIS", dueOn: "2027-01-15" },
];

/** Items for a period (YYYY-MM): monthly returns due next month, plus licences due within 45 days of the period's end. */
export function complianceForPeriod(period: string, licences: LicenceRenewal[] = DEFAULT_LICENCES) {
  const [y, m] = period.split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 1)); // first day of next month
  const ny = next.getUTCFullYear();
  const nm = String(next.getUTCMonth() + 1).padStart(2, "0");
  const items = MONTHLY_COMPLIANCE.map((t) => ({
    period,
    code: t.code,
    title: `${t.title} for ${monthName(period)}`,
    authority: t.authority,
    dueOn: `${ny}-${nm}-${String(t.dueDayNextMonth).padStart(2, "0")}`,
  }));
  const end = new Date(Date.UTC(y, m, 0));
  const horizon = new Date(end.getTime() + 45 * 86_400_000).toISOString().slice(0, 10);
  const start = `${period}-01`;
  for (const l of licences) {
    if (l.dueOn >= start && l.dueOn <= horizon) items.push({ period, code: l.code, title: l.title, authority: l.authority, dueOn: l.dueOn });
  }
  return items.sort((a, b) => (a.dueOn < b.dueOn ? -1 : a.dueOn > b.dueOn ? 1 : 0));
}

export function monthName(period: string) {
  const [y, m] = period.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Licence renewals typed into Settings, one per line: code, title, authority, YYYY-MM-DD. */
export function parseLicences(text: string): LicenceRenewal[] {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line, i) => {
      const parts = line.split(",").map((p) => p.trim());
      if (parts.length < 4) throw new Error(`Licence line ${i + 1} needs code, title, authority and renewal date.`);
      const dueOn = parts[parts.length - 1];
      const authority = parts[parts.length - 2];
      const [code, ...rest] = parts.slice(0, -2);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) throw new Error(`Licence line ${i + 1}: write the renewal date as YYYY-MM-DD.`);
      if (!/^[a-z0-9_]+$/.test(code)) throw new Error(`Licence line ${i + 1}: the code uses lower-case letters, numbers and underscores only.`);
      return { code, title: rest.join(", "), authority, dueOn };
    });
}
