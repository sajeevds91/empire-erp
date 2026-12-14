import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { fileStore, safeKey } from "@/lib/files";

/** Serves an uploaded photo to signed-in staff only. */
export async function GET(_req: Request, ctx: { params: Promise<{ key: string[] }> }) {
  const u = await currentUser();
  if (!u) return new NextResponse("Sign in to see this file.", { status: 401 });
  let key: string;
  try {
    key = safeKey((await ctx.params).key);
  } catch {
    return new NextResponse("Not found.", { status: 404 });
  }
  const f = await fileStore().get(key);
  if (!f) return new NextResponse("Not found.", { status: 404 });
  return new NextResponse(Buffer.from(f.bytes), {
    headers: {
      "content-type": f.contentType,
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'",
    },
  });
}
