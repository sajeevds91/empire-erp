import { deflateSync } from "node:zlib";

/*
 * Tiny generated PNGs that stand in for photos in the demo: a coloured card
 * with a darker band, so each packaging kind looks different at a glance.
 */

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** A w x h RGB PNG: the base colour, with a band of the dark colour across the lower third. */
export function swatchPng(base: string, dark: string, w = 96, h = 72): Uint8Array {
  const [r, g, b] = hex(base);
  const [dr, dg, db] = hex(dark);
  const raw = new Uint8Array(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const row = y * (1 + w * 3);
    raw[row] = 0; // no filter
    const band = y > (h * 2) / 3;
    for (let x = 0; x < w; x++) {
      const o = row + 1 + x * 3;
      // A faint diagonal weave so it reads as a surface, not a flat block.
      const shade = (x + y) % 8 < 1 ? -10 : 0;
      raw[o] = Math.max(0, (band ? dr : r) + shade);
      raw[o + 1] = Math.max(0, (band ? dg : g) + shade);
      raw[o + 2] = Math.max(0, (band ? db : b) + shade);
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit, truecolour
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const parts = [new Uint8Array(sig), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(deflateSync(raw))), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Demo colours per packaging kind: base, then the band. */
export const KIND_SWATCH: Record<string, [string, string]> = {
  sack: ["#D9C7A0", "#8C7449"],
  filter_paper: ["#F4F1E8", "#C9C2AE"],
  string: ["#EDE6D6", "#A89A7A"],
  tag: ["#F2E3C2", "#1F5C4A"],
  envelope: ["#E7EEE9", "#4F8A73"],
  inner_carton: ["#C9A77C", "#7A5A35"],
  master_carton: ["#B88F5F", "#5E4325"],
  overwrap_film: ["#E3ECF1", "#8FA9B8"],
  label: ["#FFFFFF", "#B8651B"],
};
