import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { currentCustomer } from "@/lib/portal-auth";
import { fileStore } from "@/lib/files";
import { customerPhotoKey } from "@/services/quality";

/** A pre-shipment photo of the customer's own tea: the cup, the infused leaf or the dry leaf. */
export async function GET(_req: Request, ctx: { params: Promise<{ check: string; kind: string }> }) {
  const c = await currentCustomer();
  if (!c) return new NextResponse("Sign in to see this photo.", { status: 401 });
  const { check, kind } = await ctx.params;
  const db = await getDb();
  const key = Number.isInteger(Number(check)) ? await customerPhotoKey(db, c.customer.id, Number(check), kind) : null;
  const f = key ? await fileStore().get(key) : null;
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
