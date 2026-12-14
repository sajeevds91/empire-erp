"use server";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { saveTreasury } from "@/services/treasury";
import { attempt, num, str } from "./util";

const BACK = "/finance?tab=capital";

export async function treasuryAction(fd: FormData) {
  await requireUser("editFinance");
  await attempt(
    BACK,
    async () => {
      const facilities = [0, 1, 2, 3].map((i) => ({ name: str(fd, `f${i}name`), limitUsd: num(fd, `f${i}limit`) ?? 0, drawnUsd: num(fd, `f${i}drawn`) ?? 0 }));
      const cash = num(fd, "cash");
      if (cash === undefined) throw new Error("Enter the cash at the bank in USD.");
      await saveTreasury(await getDb(), { cashUsd: cash, facilities });
    },
    "Cash and facilities saved.",
  );
}
