/**
 * Signed session cookie. Uses Web Crypto only, so it works in the proxy and in
 * server code alike. The token carries the user id, role and the user's
 * session version; the server re-checks the version against the database on
 * every page, so a password change or deactivation ends old sessions.
 */
export const SESSION_COOKIE = "empire_session";
export const SESSION_HOURS = 12;

export type Role = "director" | "sales" | "coordinator" | "taster" | "warehouse" | "accounts" | "buyer" | "planner" | "factory" | "quality";
export const ROLES: Role[] = ["director", "sales", "coordinator", "taster", "warehouse", "accounts", "buyer", "planner", "factory", "quality"];

export interface SessionPayload {
  uid: number;
  role: Role;
  name: string;
  v: number; // session version
  exp: number; // unix seconds
  /** Who the token is for. Staff and portal tokens are signed alike, so this keeps them apart. */
  aud: "staff";
}

export const PORTAL_COOKIE = "empire_portal";
export const PORTAL_HOURS = 12;

export interface PortalPayload {
  cuid: number; // customer user id
  cid: number; // customer id
  name: string;
  v: number;
  exp: number;
  aud: "portal";
}

export const PREVIEW_COOKIE = "empire_view";

/** A director's "View as" choice: a role, or "customer:<id>". It changes what is shown, never what is allowed. */
export interface PreviewPayload {
  uid: number;
  view: string;
  exp: number;
  aud: "preview";
}

/** The server's signing secret; also the root for the key that seals stored tokens. */
export function sessionSecret(): string {
  return secret();
}

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return s;
  if (process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set (at least 32 characters) in production.");
  }
  return "development-only-secret-change-me-0000000000";
}

const enc = new TextEncoder();
const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf))))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const fromB64url = (s: string) => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};

async function key() {
  return crypto.subtle.importKey("raw", enc.encode(secret()), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function sign(payload: object): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", await key(), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

/** The signed payload if the signature is good, the token is unexpired and it is for this audience. */
async function verify<T extends { exp: number; aud: string }>(token: string | undefined, aud: T["aud"]): Promise<T | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await key(), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const p = JSON.parse(new TextDecoder().decode(fromB64url(body))) as T;
    if (typeof p.exp !== "number" || p.exp < Date.now() / 1000) return null;
    if (p.aud !== aud) return null;
    return p;
  } catch {
    return null;
  }
}

/** Staff sessions only. */
export async function signSession(p: Omit<SessionPayload, "exp" | "aud">, hours = SESSION_HOURS): Promise<string> {
  return sign({ ...p, aud: "staff", exp: Math.floor(Date.now() / 1000) + hours * 3600 } satisfies SessionPayload);
}

export async function verifySession(token: string | undefined): Promise<SessionPayload | null> {
  const p = await verify<SessionPayload>(token, "staff");
  return p && ROLES.includes(p.role) ? p : null;
}

/** Customer portal sessions only. */
export async function signPortal(p: Omit<PortalPayload, "exp" | "aud">, hours = PORTAL_HOURS): Promise<string> {
  return sign({ ...p, aud: "portal", exp: Math.floor(Date.now() / 1000) + hours * 3600 } satisfies PortalPayload);
}

export async function verifyPortal(token: string | undefined): Promise<PortalPayload | null> {
  const p = await verify<PortalPayload>(token, "portal");
  return p && Number.isInteger(p.cuid) && Number.isInteger(p.cid) ? p : null;
}

/** "View as" previews only. */
export async function signPreview(p: Omit<PreviewPayload, "exp" | "aud">, hours = SESSION_HOURS): Promise<string> {
  return sign({ ...p, aud: "preview", exp: Math.floor(Date.now() / 1000) + hours * 3600 } satisfies PreviewPayload);
}

export async function verifyPreview(token: string | undefined): Promise<PreviewPayload | null> {
  const p = await verify<PreviewPayload>(token, "preview");
  return p && Number.isInteger(p.uid) && typeof p.view === "string" ? p : null;
}

/** What each role may do. Directors may do everything. */
export const PERMISSIONS = {
  viewDirectors: ["director"],
  manageUsers: ["director"],
  editSettings: ["director"],
  uploadPnl: ["director"],
  overridePi: ["director"],
  importAuction: ["director", "warehouse", "coordinator", "buyer"],
  recordQc: ["director", "warehouse", "taster", "quality"],
  editBlends: ["director", "taster", "sales"],
  approveBlends: ["director", "taster"],
  editCustomers: ["director", "sales"],
  editOrders: ["director", "sales", "coordinator"],
  /** Order notes and follow-ups: every staff role but accounts. */
  workOrders: ["director", "sales", "coordinator", "taster", "warehouse", "buyer", "planner", "factory", "quality"],
  allocateStock: ["director", "coordinator", "warehouse", "planner"],
  issuePi: ["director", "sales"],
  editProduction: ["director", "coordinator", "warehouse", "planner", "factory"],
  editProcurement: ["director", "coordinator", "warehouse", "buyer"],
  editShipping: ["director", "coordinator"],
  viewFinance: ["director", "accounts"],
  viewQuickBooks: ["director", "accounts"],
  syncQuickBooks: ["director", "accounts"],
  manageQuickBooks: ["director"],
  editFinance: ["director"],
  viewPeople: ["director", "coordinator"],
  editPeople: ["director"],
  recordMuster: ["director", "coordinator", "warehouse", "factory"],
  editLeads: ["director", "sales"],
  editCompliance: ["director"],
  /** Buy tea: for an order it posts at once, for stock it waits for a director. */
  requestPurchase: ["director", "buyer"],
  approvePurchase: ["director"],
  viewWarehouse: ["director", "coordinator", "warehouse", "planner", "factory", "quality"],
  /** Put away, move pallets, flag positions, count. */
  editWarehouse: ["director", "warehouse"],
  /** Approve a count's adjustments, and change the rack layout. */
  approveCount: ["director"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | undefined, perm: Permission): boolean {
  return !!role && (PERMISSIONS[perm] as readonly Role[]).includes(role);
}

/**
 * Whether the sign-in cookie gets the Secure flag. Browsers drop a Secure
 * cookie sent over plain http (Safari even on localhost), so it follows the
 * request: https (directly or behind a proxy) gets Secure, http does not.
 * COOKIE_SECURE=1/0 overrides; on Vercel it is always Secure.
 */
export function cookieSecure(opts: { forwardedProto?: string | null; override?: string; onVercel?: boolean }): boolean {
  const o = opts.override?.trim().toLowerCase();
  if (o === "1" || o === "true") return true;
  if (o === "0" || o === "false") return false;
  if (opts.onVercel) return true;
  const proto = opts.forwardedProto?.split(",")[0]?.trim().toLowerCase();
  return proto === "https";
}
