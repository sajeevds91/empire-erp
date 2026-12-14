import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { sessionSecret } from "./session-token";

/*
 * Seals short secrets (QuickBooks tokens) for storage: AES-256-GCM with a key
 * derived from SESSION_SECRET by HKDF. Format: v1.<iv>.<ciphertext+tag>, base64url.
 * Changing SESSION_SECRET makes sealed values unreadable: reconnect then.
 */

const key = () => Buffer.from(hkdfSync("sha256", sessionSecret(), "empire-erp", "crypto-box v1", 32));

export function seal(text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(text, "utf8"), c.final(), c.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

export function open(sealed: string): string {
  const [v, ivS, bodyS] = sealed.split(".");
  if (v !== "v1" || !ivS || !bodyS) throw new Error("Not a sealed value.");
  const body = Buffer.from(bodyS, "base64url");
  if (body.length < 17) throw new Error("Not a sealed value.");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(ivS, "base64url"));
  d.setAuthTag(body.subarray(body.length - 16));
  return Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]).toString("utf8");
}
