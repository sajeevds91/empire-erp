"use server";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { decidePurchase, requestPurchase } from "@/services/buying";
import { attempt, num, optStr, str } from "./util";

export async function purchaseAction(fd: FormData) {
  const u = await requireUser("requestPurchase");
  const back = `/buying?standard=${encodeURIComponent(str(fd, "standardId"))}`;
  let msg = "";
  await attempt(
    back,
    async () => {
      const purpose = str(fd, "purpose") as "order" | "stock";
      const r = await requestPurchase(
        await getDb(),
        {
          purpose,
          orderId: num(fd, "orderId") ?? null,
          standardId: num(fd, "standardId") ?? 0,
          saleNo: optStr(fd, "saleNo"),
          saleDate: str(fd, "saleDate"),
          broker: optStr(fd, "broker"),
          brokerLot: optStr(fd, "brokerLot"),
          garden: optStr(fd, "garden"),
          grade: optStr(fd, "grade"),
          kg: num(fd, "kg") ?? 0,
          pricePerKg: num(fd, "price") ?? 0,
          notes: optStr(fd, "notes"),
        },
        u.name || u.email,
      );
      msg =
        r.status === "posted"
          ? "Bought for the order and booked into stock."
          : purpose === "order"
            ? "That's more than the order still needs of this standard, or its blends don't use it, so it went to a director for approval. Nothing is booked until it is approved."
            : "Sent to a director for approval. Nothing is booked until it is approved.";
      return `${back}&ok=${encodeURIComponent(msg)}`;
    },
  );
}

export async function decidePurchaseAction(fd: FormData) {
  const u = await requireUser("approvePurchase");
  const approve = str(fd, "decision") === "approve";
  await attempt(
    "/buying",
    async () => {
      await decidePurchase(await getDb(), num(fd, "id") ?? 0, approve, u.name || u.email, optStr(fd, "note"));
    },
    approve ? "Approved and booked into stock." : "Rejected. Nothing was booked.",
  );
}
