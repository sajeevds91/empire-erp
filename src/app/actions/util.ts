import { redirect, unstable_rethrow } from "next/navigation";

export const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v.trim() : "";
};
export const optStr = (fd: FormData, k: string) => str(fd, k) || undefined;
export const num = (fd: FormData, k: string) => {
  const s = str(fd, k);
  if (!s) return undefined;
  const n = Number(s.replace(/,/g, ""));
  return Number.isFinite(n) ? n : undefined;
};

/** Runs work; on error goes back to `back` with the message; on success to `next`. */
export async function attempt(back: string, work: () => Promise<string | void>, okMsg?: string): Promise<never> {
  let dest: string;
  try {
    const r = await work();
    dest = r ?? back;
    if (okMsg) dest += (dest.includes("?") ? "&" : "?") + "ok=" + encodeURIComponent(okMsg);
  } catch (e) {
    unstable_rethrow(e);
    const msg = e instanceof Error ? e.message : String(e);
    dest = back + (back.includes("?") ? "&" : "?") + "error=" + encodeURIComponent(msg);
  }
  redirect(dest);
}
