"use server";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { storeUploadedPhoto } from "@/lib/photo-upload";
import { recordIntakeQc, recordPreShipmentQc, type QcPhotos, type QcResult } from "@/services/quality";
import { setSetting } from "@/services/settings";
import { attempt, num, optStr, str } from "./util";

async function photos(fd: FormData, parts: string[]): Promise<QcPhotos> {
  const out: QcPhotos = {};
  for (const k of ["cup", "infused", "dry"] as const) {
    const key = await storeUploadedPhoto(fd, k, parts);
    if (key) out[k] = key;
  }
  return out;
}

export async function intakeQcAction(fd: FormData) {
  const u = await requireUser("recordQc");
  await attempt("/quality", async () => {
    const lotId = num(fd, "lotId") ?? 0;
    await recordIntakeQc(await getDb(), {
      lotId,
      result: str(fd, "result") as QcResult,
      moisturePct: num(fd, "moisture") ?? null,
      appearance: optStr(fd, "appearance"),
      liquor: optStr(fd, "liquor"),
      notes: optStr(fd, "notes"),
      photos: await photos(fd, ["qc", `lot-${lotId}`]),
      by: u.name || u.email,
    });
  }, "Intake check saved.");
}

export async function preShipmentQcAction(fd: FormData) {
  const u = await requireUser("recordQc");
  await attempt("/quality", async () => {
    const shopOrderId = num(fd, "shopOrderId") ?? 0;
    await recordPreShipmentQc(await getDb(), {
      shopOrderId,
      result: str(fd, "result") as QcResult,
      moisturePct: num(fd, "moisture") ?? null,
      appearance: optStr(fd, "appearance"),
      liquor: optStr(fd, "liquor"),
      notes: optStr(fd, "notes"),
      photos: await photos(fd, ["qc", `so-${shopOrderId}`]),
      by: u.name || u.email,
    });
  }, "Pre-shipment check saved.");
}

export async function moistureLimitAction(fd: FormData) {
  await requireUser("editSettings");
  await attempt("/quality", async () => {
    const v = num(fd, "limit");
    if (v == null || !(v > 0 && v < 20)) throw new Error("Enter a moisture limit between 0 and 20%.");
    await setSetting(await getDb(), "quality", { moistureMaxPct: Math.round(v * 10) / 10 });
  }, "Moisture limit saved.");
}
