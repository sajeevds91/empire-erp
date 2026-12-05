// Builds the emblem, favicons and home-screen icons from public/brand/empire-kenya-logo.jpg.
// Run: node scripts/brand-assets.mjs
import sharp from "sharp";

const src = "public/brand/empire-kenya-logo.jpg";
// The emblem sits above the wordmark: crop a square around it, clear of the lettering.
const crop = { left: 129, top: 82, width: 228, height: 228 };
const BG = [247, 247, 247];

/** Key the off-white background out softly, taking it back out of the edges so they sit cleanly on any colour. */
function keyOut(data, w, h) {
  const out = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const [r, g, b] = [data[i * 3], data[i * 3 + 1], data[i * 3 + 2]];
    const d = Math.abs(r - BG[0]) + Math.abs(g - BG[1]) + Math.abs(b - BG[2]);
    const a = Math.max(0, Math.min(1, (d - 10) / 50));
    const un = (c, k) => (a > 0 ? Math.max(0, Math.min(255, Math.round((c - BG[k] * (1 - a)) / a))) : 0);
    out.set([un(r, 0), un(g, 1), un(b, 2), Math.round(a * 255)], i * 4);
  }
  return out;
}

// The full logo, trimmed to emblem and wordmark, on a transparent background.
{
  const full = { left: 46, top: 96, width: 354, height: 256 };
  const { data, info } = await sharp(src).extract(full).raw().toBuffer({ resolveWithObject: true });
  await sharp(keyOut(data, info.width, info.height), { raw: { width: info.width, height: info.height, channels: 4 } }).png().toFile("public/brand/empire-kenya-logo.png");
}

const { data, info } = await sharp(src).extract(crop).raw().toBuffer({ resolveWithObject: true });
const out = keyOut(data, info.width, info.height);
const raw = () => sharp(out, { raw: { width: info.width, height: info.height, channels: 4 } });

await raw().resize(240, 240).png().toFile("public/brand/emblem.png");
await raw().resize(32, 32).png().toFile("src/app/icon.png");

const tile = async (size, file) => {
  const inner = Math.round(size * 0.8);
  const em = await raw().resize(inner, inner).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: { r: 246, g: 243, b: 238, alpha: 1 } } })
    .composite([{ input: em, gravity: "center" }])
    .png()
    .toFile(file);
};
await tile(180, "src/app/apple-icon.png");
await tile(192, "public/brand/icon-192.png");
await tile(512, "public/brand/icon-512.png");
console.log("Brand assets written.");
