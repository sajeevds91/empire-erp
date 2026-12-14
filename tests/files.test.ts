import { describe, expect, it } from "vitest";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkImage, localFileStore, safeKey } from "@/lib/files";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]);
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
const enc = (s: string) => new TextEncoder().encode(s);
const REFUSED = "Upload a JPG, PNG or WebP photo up to 8 MB.";

describe("checking an upload is a photo", () => {
  it("accepts JPG, PNG and WebP by their bytes, whatever the declared type", () => {
    expect(checkImage(PNG, "image/png")).toBe("image/png");
    expect(checkImage(JPG, "application/octet-stream")).toBe("image/jpeg");
    expect(checkImage(WEBP, "image/webp")).toBe("image/webp");
  });
  it("refuses an SVG or HTML file dressed up as a PNG", () => {
    expect(() => checkImage(enc('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "image/png")).toThrow(REFUSED);
    expect(() => checkImage(enc("<!doctype html><html><body>hi</body></html>"), "image/png")).toThrow(REFUSED);
  });
  it("refuses anything over 8 MB", () => {
    const big = new Uint8Array(9 * 1024 * 1024);
    big.set(PNG);
    expect(() => checkImage(big, "image/png")).toThrow(REFUSED);
  });
  it("refuses an empty file", () => expect(() => checkImage(new Uint8Array(), "image/png")).toThrow(REFUSED));
});

describe("safe keys", () => {
  it("keeps lower-case letters, digits and dashes", () => {
    expect(safeKey(["po", "12", "line-3"])).toBe("po/12/line-3");
  });
  it("throws on a parent-folder segment or a slash", () => {
    expect(() => safeKey(["..", "x"])).toThrow();
    expect(() => safeKey(["po", "a/b"])).toThrow();
    expect(() => safeKey(["PO", "x"])).toThrow();
    expect(() => safeKey([])).toThrow();
  });
});

describe("local file store", () => {
  it("round-trips bytes and type inside its root", async () => {
    const root = mkdtempSync(join(tmpdir(), "files-"));
    const store = localFileStore(root);
    await store.put("po/1/line-2", PNG, "image/png");
    const got = await store.get("po/1/line-2");
    expect(got?.contentType).toBe("image/png");
    expect([...got!.bytes]).toEqual([...PNG]);
    expect(readdirSync(join(root, "po", "1")).sort()).toEqual(["line-2", "line-2.type"]);
    expect(await store.get("po/1/nothing")).toBeNull();
  });
  it("refuses a key that would leave its root", async () => {
    const store = localFileStore(mkdtempSync(join(tmpdir(), "files-")));
    await expect(store.put("../escape", PNG, "image/png")).rejects.toThrow();
    await expect(store.get("../../etc/passwd")).rejects.toThrow();
  });
});
