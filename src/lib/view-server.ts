import { cookies } from "next/headers";
import { currentUser, type CurrentUser } from "./auth";
import { PREVIEW_COOKIE, verifyPreview } from "./session-token";
import { resolveView, type View } from "./views";

/** The signed-in staff user's view, with a director's preview applied. */
export async function currentView(u?: CurrentUser | null): Promise<View | null> {
  const user = u === undefined ? await currentUser() : u;
  if (!user) return null;
  const p = await verifyPreview((await cookies()).get(PREVIEW_COOKIE)?.value);
  return resolveView(user, p);
}
