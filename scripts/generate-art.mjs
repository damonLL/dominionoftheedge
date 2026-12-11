// Generates the game's painted art with Workers AI (FLUX.2 [dev]) through the
// Cloudflare REST API, using the prompts in art/prompts.json.
//
//   CF_ACCOUNT_ID=... CF_WORKERS_AI_TOKEN=... node scripts/generate-art.mjs [options]
//
// Options:
//   --batch 1|2       only images from one batch
//   --only a,b        only these files (names without extension)
//   --force           regenerate files that already exist
//   --seed N          override the seed (useful for alternate takes)
//   --suffix -v2      append to output names (for alternate takes)
//   --concurrency N   parallel requests (default 3)
//
// Images are written to art/raw/ and every request is logged to
// art/generated.json, so you can see exactly which prompt made which image.
// The token is read from the environment and never printed.

import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const { CF_ACCOUNT_ID, CF_WORKERS_AI_TOKEN } = process.env;
if (!CF_ACCOUNT_ID || !CF_WORKERS_AI_TOKEN) {
  console.error("Set CF_ACCOUNT_ID and CF_WORKERS_AI_TOKEN first.");
  process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
const spec = JSON.parse(await readFile("art/prompts.json", "utf8"));
const LOG = "art/generated.json";
const log = existsSync(LOG) ? JSON.parse(await readFile(LOG, "utf8")) : [];

let jobs = spec.images.filter(
  (img) => (!args.batch || img.batch === Number(args.batch)) && (!args.only || args.only.split(",").includes(img.file)),
);
const outName = (img) => `${img.file}${args.suffix ?? ""}`;
const exists = (img) => ["jpg", "png", "webp"].some((ext) => existsSync(join("art/raw", `${outName(img)}.${ext}`)));
if (!args.force) jobs = jobs.filter((img) => !exists(img));

console.log(`Generating ${jobs.length} image(s) with ${spec.model}`);
let stopped = null;

async function run(img) {
  if (stopped) return;
  const prompt = [
    img.prompt,
    img.style ? spec.styles[img.style] : "",
    img.reference ? spec.referenceInstruction : "",
    spec.negative,
  ]
    .filter(Boolean)
    .join(" ");
  const seed = Number(args.seed ?? img.seed);

  const form = new FormData();
  form.append("prompt", prompt);
  form.append("width", String(img.width));
  form.append("height", String(img.height));
  form.append("steps", String(img.steps ?? spec.steps));
  form.append("seed", String(seed));
  if (img.reference) {
    const ref = await readFile(join("art/raw", img.reference));
    form.append("input_image_0", new Blob([ref], { type: "image/png" }), img.reference);
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT_ID}/ai/run/${spec.model}`;
  const started = Date.now();
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${CF_WORKERS_AI_TOKEN}` }, body: form });
    const json = await res.json().catch(() => null);
    if (res.ok && json?.success && json.result?.image) {
      const bytes = Buffer.from(json.result.image, "base64");
      const ext = bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpg" : bytes[0] === 0x89 ? "png" : "webp";
      const file = `${outName(img)}.${ext}`;
      await writeFile(join("art/raw", file), bytes);
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      log.push({
        file,
        batch: img.batch,
        model: spec.model,
        width: img.width,
        height: img.height,
        steps: img.steps ?? spec.steps,
        seed,
        reference: img.reference ?? null,
        prompt,
        seconds: Number(seconds),
        createdAt: new Date().toISOString(),
      });
      await writeFile(LOG, JSON.stringify(log, null, 2));
      console.log(`  ok   ${file} (${seconds}s)`);
      return;
    }
    const message = json?.errors?.map((e) => `${e.code ?? ""} ${e.message}`).join("; ") || `HTTP ${res.status}`;
    if (/quota|neuron|billing|limit exceeded|payment/i.test(message) || res.status === 401 || res.status === 403) {
      stopped = `${img.file}: ${message}`;
      console.error(`  STOP ${stopped}`);
      return;
    }
    console.error(`  retry ${img.file} (attempt ${attempt}): ${message}`);
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  console.error(`  FAIL ${img.file}`);
}

const queue = [...jobs];
const workers = Array.from({ length: Number(args.concurrency ?? 3) }, async () => {
  while (queue.length && !stopped) await run(queue.shift());
});
await Promise.all(workers);
if (stopped) {
  console.error(`Stopped: ${stopped}`);
  process.exit(2);
}

function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    const key = list[i].replace(/^--/, "");
    const next = list[i + 1];
    if (!next || next.startsWith("--")) out[key] = true;
    else out[key] = list[++i];
  }
  return out;
}
