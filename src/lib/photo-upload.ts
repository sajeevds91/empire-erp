import { checkImage, fileStore, MAX_IMAGE_BYTES, safeKey } from "./files";

/** Reads one uploaded photo field, checks it is a real JPG, PNG or WebP, and stores it under the key parts. */
export async function storeUploadedPhoto(fd: FormData, field: string, parts: string[]): Promise<string | null> {
  const f = fd.get(field);
  if (!(f instanceof File) || f.size === 0) return null;
  if (f.size > MAX_IMAGE_BYTES) throw new Error("Upload a JPG, PNG or WebP photo up to 8 MB.");
  const bytes = new Uint8Array(await f.arrayBuffer());
  const type = checkImage(bytes, f.type);
  const key = safeKey([...parts, `${field}-${Date.now().toString(36)}`]);
  await fileStore().put(key, bytes, type);
  return key;
}
