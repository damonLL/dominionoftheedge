// Converts painted art from art/raw/ into game-ready WebP files in src/assets/art/.
//
//   npm run art
//
// File names come from art/ART_BRIEF.md. Each kind of image gets its own size
// and crop. The game picks up whatever exists and falls back to procedural
// SVG for anything missing, so you can add art a few files at a time.

import { mkdir, readdir } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import sharp from "sharp";

const RAW = "art/raw";
const OUT = "src/assets/art";

/** Size and crop rules, matched by file-name prefix. */
const RULES = [
  { match: /^00-style-anchor$/, width: 2400, quality: 82 },
  { match: /^01-map-backdrop$/, width: 2000, quality: 78 },
  { match: /^(victory-|draw$)/, width: 2000, quality: 80 },
  { match: /^planet-/, square: 384, quality: 86 },
  { match: /^nexus-/, square: 512, quality: 86 },
  { match: /^emblem-/, square: 512, quality: 90 },
  { match: /^patch-/, square: 512, quality: 88 },
  { match: /^commander-/, width: 800, height: 1000, quality: 84 },
];

// Alternate takes (-alt) and the style reference copy (-ref) aren't used by the game.
const inputs = (await readdir(RAW)).filter((f) => /\.(png|jpe?g|webp)$/i.test(f) && !/-(alt|ref)\./.test(f));
if (inputs.length === 0) {
  console.log(`No images in ${RAW}/ yet. See art/ART_BRIEF.md for the list.`);
  process.exit(0);
}
await mkdir(OUT, { recursive: true });

for (const file of inputs) {
  const name = basename(file, extname(file));
  const rule = RULES.find((r) => r.match.test(name)) ?? { width: 1600, quality: 80 };
  let img = sharp(join(RAW, file)).rotate();

  if (rule.square) {
    img = img.resize(rule.square, rule.square, { fit: "cover", position: "centre" });
  } else if (rule.height) {
    img = img.resize(rule.width, rule.height, { fit: "cover", position: "attention" });
  } else {
    img = img.resize({ width: rule.width, withoutEnlargement: true });
  }

  const out = join(OUT, `${name}.webp`);
  const info = await img.webp({ quality: rule.quality, alphaQuality: 90 }).toFile(out);
  console.log(`${file.padEnd(28)} → ${out} (${info.width}×${info.height}, ${(info.size / 1024).toFixed(0)} KB)`);
}
