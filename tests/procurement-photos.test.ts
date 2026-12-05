import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { memoryDb, type Db } from "@/db/client";
import { bills, packagingItems, poLines, purchaseOrders, suppliers } from "@/db/schema";
import { seedDemo } from "@/demo/seed";
import { createPo, markPoOrdered, receivePo, receivePoLine, setItemPhoto } from "@/services/procurement";

const TODAY = "2026-12-05";
const NEED_PHOTO = "Add a photo of the goods to receive this line.";

describe("receiving packaging line by line, with a photo", () => {
  let db: Db;
  let poId: number;
  let lineIds: number[];
  let itemIds: number[];
  beforeAll(async () => {
    db = await memoryDb();
    await seedDemo(db, TODAY);
    const sup = (await db.select().from(suppliers)).find((s) => s.kind === "packaging")!.id;
    itemIds = (await db.select().from(packagingItems)).slice(0, 2).map((i) => i.id);
    const po = await createPo(db, { supplierId: sup, lines: itemIds.map((itemId) => ({ itemId, qty: 100, unitCost: 2 })), by: "t" });
    poId = po.id;
    lineIds = (await db.select().from(poLines).where(eq(poLines.poId, po.id))).map((l) => l.id);
  }, 180_000);

  it("won't receive a line before the PO is sent", async () => {
    await expect(receivePoLine(db, lineIds[0], { qty: 100, photoKey: "po/x/line-1", on: TODAY, by: "t" })).rejects.toThrow("Send the purchase order before receiving it.");
    await markPoOrdered(db, poId, TODAY);
  });

  it("won't receive a line without a photo", async () => {
    await expect(receivePoLine(db, lineIds[0], { qty: 100, photoKey: "", on: TODAY, by: "t" })).rejects.toThrow(NEED_PHOTO);
  });

  it("won't receive a whole PO while a line has no photo", async () => {
    await expect(receivePo(db, poId, TODAY)).rejects.toThrow(NEED_PHOTO);
  });

  it("receiving a line with a photo adds the qty to stock and records who and when", async () => {
    const before = (await db.query.packagingItems.findFirst({ where: eq(packagingItems.id, itemIds[0]) }))!.onHand;
    await receivePoLine(db, lineIds[0], { qty: 96, photoKey: "po/1/line-1", on: TODAY, by: "Store clerk" });
    const after = (await db.query.packagingItems.findFirst({ where: eq(packagingItems.id, itemIds[0]) }))!.onHand;
    expect(after).toBe(before + 96);
    const line = (await db.query.poLines.findFirst({ where: eq(poLines.id, lineIds[0]) }))!;
    expect(line).toMatchObject({ receivedQty: 96, receivedOn: TODAY, receivedBy: "Store clerk", photoKey: "po/1/line-1" });
    const po = (await db.query.purchaseOrders.findFirst({ where: eq(purchaseOrders.id, poId) }))!;
    expect(po.status).toBe("ordered");
    await expect(receivePoLine(db, lineIds[0], { qty: 4, photoKey: "po/1/line-1b", on: TODAY, by: "t" })).rejects.toThrow(/already received/);
  });

  it("refuses zero or negative qty", async () => {
    await expect(receivePoLine(db, lineIds[1], { qty: 0, photoKey: "po/1/line-2", on: TODAY, by: "t" })).rejects.toThrow("Enter the quantity received, more than 0.");
  });

  it("receiving the last line closes the PO and books the bill for what came in", async () => {
    await receivePoLine(db, lineIds[1], { qty: 100, photoKey: "po/1/line-2", on: TODAY, by: "t" });
    const po = (await db.query.purchaseOrders.findFirst({ where: eq(purchaseOrders.id, poId) }))!;
    expect(po).toMatchObject({ status: "received", receivedOn: TODAY });
    const bill = (await db.select().from(bills).where(eq(bills.poId, poId)))[0];
    expect(bill.amount).toBe((96 + 100) * 2);
  });

  it("a whole PO can be received when every line has a photo", async () => {
    const sup = (await db.select().from(suppliers)).find((s) => s.kind === "packaging")!.id;
    const po = await createPo(db, { supplierId: sup, lines: [{ itemId: itemIds[0], qty: 10, unitCost: 1 }], by: "t" });
    await markPoOrdered(db, po.id, TODAY);
    await receivePo(db, po.id, TODAY, { photoFor: (lineId) => `po/${po.id}/line-${lineId}` });
    const line = (await db.select().from(poLines).where(eq(poLines.poId, po.id)))[0];
    expect(line.photoKey).toBe(`po/${po.id}/line-${line.id}`);
    expect(line.receivedQty).toBe(10);
  });

  it("keeps a reference picture on a packaging item", async () => {
    await setItemPhoto(db, itemIds[0], "items/item-1");
    expect((await db.query.packagingItems.findFirst({ where: eq(packagingItems.id, itemIds[0]) }))!.photoKey).toBe("items/item-1");
  });
});
