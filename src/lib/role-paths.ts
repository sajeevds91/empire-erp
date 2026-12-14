import type { Role } from "./session-token";

/*
 * Where each role may go. Pure, so the proxy (edge) and pages share it.
 * Director, sales, coordinator, taster and warehouse are governed by page
 * permissions as before. The narrower roles are fenced to their own work,
 * their account page and the file server.
 */

const COMMON: RegExp[] = [/^\/account$/, /^\/api\/files\/.+$/];
const under = (...roots: string[]) => roots.map((r) => new RegExp(`^${r}(\\/.*)?$`));

const FENCES: Partial<Record<Role, RegExp[]>> = {
  accounts: [...under("/finance", "/api/quickbooks")],
  buyer: [...under("/lots", "/procurement", "/buying")],
  planner: [...under("/production", "/planning", "/blends", "/warehouse", "/procurement/inbound"), /^\/orders\/\d+$/],
  factory: [...under("/factory", "/production/actuals", "/people/muster", "/warehouse"), /^\/production\/\d+$/],
  quality: [...under("/quality", "/lots", "/samples", "/warehouse")],
};

const HOME: Partial<Record<Role, string>> = {
  warehouse: "/warehouse",
  sales: "/sales/my",
  accounts: "/finance",
  buyer: "/buying",
  planner: "/production/board",
  factory: "/factory",
  quality: "/quality",
};

export function pathAllowed(role: Role, path: string): boolean {
  const fence = FENCES[role];
  if (!fence) return true;
  return [...COMMON, ...fence].some((r) => r.test(path));
}

export function roleHome(role: Role): string {
  return HOME[role] ?? "/";
}
