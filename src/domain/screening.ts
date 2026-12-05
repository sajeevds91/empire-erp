/*
 * Screening new applicants against a list of people Empire doesn't want to
 * let in quietly: competitors, and people fishing for prices or recipes. A
 * hit holds the application for a director; the applicant never learns of it.
 */

export interface Applicant {
  company: string;
  email: string;
  phone?: string | null;
}

export interface ScreeningEntry {
  kind: string; // competitor | info_seeker | domain | company | phone | email
  value: string;
  reason: string;
}

export interface Hit {
  kind: string;
  value: string;
  reason: string;
}

const SUFFIXES = new Set(["ltd", "limited", "llc", "co", "inc", "trading"]);

/** Lower case, punctuation out, and company suffixes (ltd, limited, llc, co, inc, trading) dropped. */
export function normaliseCompany(name: string): string {
  return name
    .toLowerCase()
    .replace(/<[^>]*>/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w && !SUFFIXES.has(w))
    .join(" ");
}

const emailOf = (s: string) => {
  const m = s.match(/<([^>]+)>/) ?? s.match(/([^\s<>]+@[^\s<>]+)/);
  return m ? m[1].trim().toLowerCase() : null;
};
const domainOf = (email: string | null) => (email && email.includes("@") ? email.split("@").pop()!.toLowerCase() : null);
const last9 = (s: string | null | undefined) => {
  const d = (s ?? "").replace(/\D/g, "");
  return d.length >= 9 ? d.slice(-9) : null;
};

/** Equal after normalising, or one contains the other (only for names of 4+ letters, so "tea" matches nothing). */
function sameCompany(a: string, b: string) {
  const x = normaliseCompany(a);
  const y = normaliseCompany(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (Math.min(x.length, y.length) < 4) return false;
  return ` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `);
}

/** Every screening entry the applicant matches, once each. */
export function screen(app: Applicant, list: ScreeningEntry[]): Hit[] {
  const email = app.email.trim().toLowerCase();
  const domain = domainOf(email);
  const phone = last9(app.phone);
  const hits: Hit[] = [];
  for (const e of list) {
    const v = e.value.trim();
    let hit = false;
    switch (e.kind) {
      case "email":
        hit = v.toLowerCase() === email;
        break;
      case "domain":
        hit = !!domain && v.toLowerCase().replace(/^@/, "") === domain;
        break;
      case "company":
        hit = sameCompany(app.company, v);
        break;
      case "phone":
        hit = !!phone && last9(v) === phone;
        break;
      case "competitor":
      case "info_seeker": {
        const theirEmail = emailOf(v);
        const name = v.replace(/<[^>]*>/g, "").trim();
        hit =
          (!!name && !name.includes("@") && sameCompany(app.company, name)) ||
          (!!theirEmail && theirEmail === email) ||
          (e.kind === "competitor" && !!domain && domainOf(theirEmail) === domain);
        break;
      }
    }
    if (hit) hits.push({ kind: e.kind, value: e.value, reason: e.reason });
  }
  return hits;
}

/**
 * What the applicant's own page says. Held and pending read exactly the same,
 * so a screened applicant can't tell they were screened.
 */
export function pendingCopy(status: string): { title: string; body: string } {
  switch (status) {
    case "approved":
      return { title: "Your account is open", body: "We have approved your application. Check your email for your sign-in details, then sign in to the customer portal." };
    case "rejected":
      return { title: "We can't open an account for you now", body: "Thank you for your interest in Empire Kenya. We're not able to take on your business at the moment." };
    default:
      return {
        title: "Thank you, we have your application",
        body: "Our sales team reviews every new buyer, usually within two working days. While you wait, you can talk to our assistant below about your volumes and destination port, which helps us prepare.",
      };
  }
}
