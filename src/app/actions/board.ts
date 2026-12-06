"use server";
import { getDb } from "@/db/client";
import { requireUser } from "@/lib/auth";
import { LANES, type Lane } from "@/domain/board";
import { moveOnBoard } from "@/services/board";
import { storeUploadedPhoto } from "@/lib/photo-upload";
import { attempt, num, optStr, str } from "./util";

/** One move on the job board. The rules are checked in moveOnBoard, on the server. */
export async function boardMoveAction(fd: FormData) {
  const u = await requireUser("editProduction");
  const to = str(fd, "to") as Lane;
  await attempt("/production/board", async () => {
    if (!LANES.some((l) => l.key === to)) throw new Error("Choose a lane to move it to.");
    const id = num(fd, "id");
    if (!id) throw new Error("Missing job.");
    const photoKey = to === "done" ? await storeUploadedPhoto(fd, "photo", ["jobs", `job-${id}`]) : null;
    const r = await moveOnBoard(await getDb(), { id, to, machineId: num(fd, "machineId") || undefined, kgOut: num(fd, "kgOut"), reason: optStr(fd, "reason"), photoKey, by: u.email });
    return `/production/board?ok=${encodeURIComponent(r.note)}#job-${id}`;
  });
}
