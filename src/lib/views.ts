import { ROLES, type Role } from "./session-token";

/*
 * "View as": a director can preview the app as another team sees it. The
 * preview changes the home page, the menu and the portal shown. It never
 * changes what the signed-in user is allowed to do: every permission check
 * keeps using the user's own role.
 */

export const VIEWS: { value: string; label: string; role?: Role }[] = [
  { value: "director", label: "Director", role: "director" },
  { value: "accounts", label: "Finance", role: "accounts" },
  { value: "sales", label: "Sales", role: "sales" },
  { value: "buyer", label: "Tea buyer", role: "buyer" },
  { value: "planner", label: "Production planner", role: "planner" },
  { value: "factory", label: "Factory", role: "factory" },
  { value: "quality", label: "Quality", role: "quality" },
  { value: "warehouse", label: "Warehouse", role: "warehouse" },
  { value: "customer", label: "Customer" },
];

export type View = { kind: "role"; role: Role; preview: boolean } | { kind: "customer"; customerId: number; preview: true };

/** The view to show. Only a director's own, well-formed preview counts; anything else is the user's role. */
export function resolveView(user: { id: number; role: Role }, preview: { uid: number; view: string } | null): View {
  const own: View = { kind: "role", role: user.role, preview: false };
  if (user.role !== "director" || !preview || preview.uid !== user.id) return own;
  const m = /^customer:(\d+)$/.exec(preview.view);
  if (m) return { kind: "customer", customerId: Number(m[1]), preview: true };
  if ((ROLES as string[]).includes(preview.view) && preview.view !== "director") return { kind: "role", role: preview.view as Role, preview: true };
  return own;
}

export function viewLabel(v: View): string {
  if (v.kind === "customer") return "Customer";
  return VIEWS.find((x) => x.role === v.role)?.label ?? v.role;
}
