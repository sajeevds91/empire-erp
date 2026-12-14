import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

/*
 * Where uploaded photos live. Local disk under data/uploads for now; a blob
 * store can implement the same two calls later.
 */

export interface FileStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
}

export type ImageType = "image/jpeg" | "image/png" | "image/webp";

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const REFUSED = "Upload a JPG, PNG or WebP photo up to 8 MB.";

const starts = (b: Uint8Array, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);

/**
 * The real type of an uploaded photo, from its first bytes. The declared type
 * is ignored: anything that is not a JPG, PNG or WebP, or is over 8 MB, is refused.
 */
export function checkImage(bytes: Uint8Array, _declaredType?: string): ImageType {
  if (!bytes.length || bytes.length > MAX_IMAGE_BYTES) throw new Error(REFUSED);
  if (starts(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts(bytes, [0x52, 0x49, 0x46, 0x46]) && starts(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  throw new Error(REFUSED);
}

/** Joins key segments of lower-case letters, digits and dashes; anything else throws. */
export function safeKey(parts: string[]): string {
  if (!parts.length) throw new Error("A file key needs at least one part.");
  for (const p of parts) if (!/^[a-z0-9-]+$/.test(p)) throw new Error(`Bad file key part: ${JSON.stringify(p)}`);
  return parts.join("/");
}

/** Re-checks a stored key and resolves it inside root, or throws. */
function pathFor(root: string, key: string) {
  safeKey(key.split("/"));
  const base = resolve(root);
  const full = resolve(base, key);
  if (!full.startsWith(base + sep)) throw new Error("File key leaves the store.");
  return full;
}

export function localFileStore(root = join(/* turbopackIgnore: true */ process.cwd(), "data", "uploads")): FileStore {
  return {
    async put(key, bytes, contentType) {
      const p = pathFor(root, key);
      await mkdir(/* turbopackIgnore: true */ dirname(p), { recursive: true });
      await writeFile(/* turbopackIgnore: true */ p, bytes);
      await writeFile(/* turbopackIgnore: true */ `${p}.type`, contentType);
    },
    async get(key) {
      const p = pathFor(root, key);
      try {
        const [bytes, type] = await Promise.all([readFile(/* turbopackIgnore: true */ p), readFile(/* turbopackIgnore: true */ `${p}.type`, "utf8")]);
        return { bytes: new Uint8Array(bytes), contentType: type.trim() };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
  };
}

/** The configured store. FILE_STORE=local is the default and the only one so far. */
export function fileStore(): FileStore {
  const kind = process.env.FILE_STORE ?? "local";
  if (kind !== "local") throw new Error(`FILE_STORE=${kind} is not supported yet; use local.`);
  return localFileStore(process.env.FILE_STORE_ROOT || undefined);
}
