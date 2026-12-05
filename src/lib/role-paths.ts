import type { Role } from "./session-token";

/*
 * Where each role may go. Pure, so the proxy (edge) and pages share it.
 * Only the accounts role is fenced: finance, its own account page and the
 * file server. Everyone else is governed by page permissions as before.
 */

const ACCOUNTS: RegExp[] = [/^\/finance(\/.*)?$/, /^\/account$/, /^\/api\/files\/.+$/, /^\/api\/quickbooks\/.+$/];

export function pathAllowed(role: Role, path: string): boolean {
  if (role !== "accounts") return true;
  return ACCOUNTS.some((r) => r.test(path));
}

export function roleHome(role: Role): string {
  return role === "accounts" ? "/finance" : "/";
}
