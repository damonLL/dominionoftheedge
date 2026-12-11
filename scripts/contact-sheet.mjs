// Builds art/contact-sheet.html: every generated image with its filename, prompt and settings.
// The page is a single self-contained file (previews are base64 JPEG data URIs), so it can be emailed.
// Usage: node scripts/contact-sheet.mjs [--open]
import { readFile, writeFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(import.meta.dirname, "..");
const RAW = path.join(ROOT, "art/raw");
const OUT = path.join(ROOT, "art/contact-sheet.html");
const log = JSON.parse(await readFile(path.join(ROOT, "art/generated.json"), "utf8"));

const GROUPS = [
  ["anchor", "Style anchor", (f) => f.startsWith("00-")],
  ["map", "Map backdrop", (f) => f.startsWith("01-")],
  ["planets", "Planets", (f) => f.startsWith("planet-")],
  ["nexus", "Nexus", (f) => f.startsWith("nexus-")],
  ["emblems", "Faction emblems", (f) => f.startsWith("emblem-")],
  ["commanders", "Commanders", (f) => f.startsWith("commander-")],
  ["patches", "Chapter patches", (f) => f.startsWith("patch-")],
  ["endings", "Victory and draw", (f) => f.startsWith("victory-") || f.startsWith("draw")],
];

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function statusOf(e) {
  if (e.rejected) return { key: "rejected", icon: "✕", label: "Rejected", note: e.rejected };
  if (e.alternate || e.file.includes("-alt.")) return { key: "alt", icon: "○", label: "Alternate", note: e.alternate ?? "Not used in the game" };
  return { key: "used", icon: "✓", label: e.chosen ? "Chosen, in game" : "In game", note: "" };
}

async function preview(file) {
  const src = path.join(RAW, file);
  if (!existsSync(src)) return null;
  const meta = await sharp(src).metadata();
  const wide = meta.width / meta.height > 1.2;
  const buf = await sharp(src)
    .resize({ width: wide ? 960 : 520, withoutEnlargement: true })
    .jpeg({ quality: 76, mozjpeg: true })
    .toBuffer();
  return { uri: `data:image/jpeg;base64,${buf.toString("base64")}`, wide, w: meta.width, h: meta.height };
}

const cards = [];
for (const e of log) {
  const base = path.basename(e.file);
  const group = GROUPS.find(([, , test]) => test(base))?.[0] ?? "other";
  const img = await preview(e.file);
  if (!img) {
    console.warn(`missing: ${e.file}`);
    continue;
  }
  cards.push({ e, base, group, img, status: statusOf(e) });
}

const order = { used: 0, alt: 1, rejected: 2 };
const counts = {
  total: cards.length,
  used: cards.filter((c) => c.status.key === "used").length,
  rejected: cards.filter((c) => c.status.key === "rejected").length,
  seconds: log.reduce((n, e) => n + (e.seconds ?? 0), 0),
};
const models = [...new Set(log.map((e) => e.model))];

function card({ e, base, img, status }) {
  const rows = [
    ["Model", e.model, "full"],
    ["Output", `${e.width}×${e.height}`],
    ["Seed", e.seed],
    ["Steps", e.steps],
    ["Batch", e.batch],
    ["Time", e.seconds ? `${e.seconds.toFixed(1)} s` : "–"],
    ["Folder", path.dirname(e.file) === "." ? "art/raw" : `art/raw/${path.dirname(e.file)}`],
    ["Reference image", e.reference ?? "none", "full"],
  ];
  return `
  <article class="card card--${status.key}${img.wide ? " card--wide" : ""}">
    <button class="shot" type="button" data-full="${img.uri}" aria-label="Enlarge ${esc(base)}">
      <img src="${img.uri}" alt="${esc(base)}" loading="lazy">
    </button>
    <div class="body">
      <header>
        <h3>${esc(base)}</h3>
        <span class="badge badge--${status.key}"><span aria-hidden="true">${status.icon}</span> ${status.label}</span>
      </header>
      ${status.note && status.key === "rejected" ? `<p class="why"><span aria-hidden="true">✕</span> ${esc(status.note)}</p>` : ""}
      ${status.note && status.key === "alt" ? `<p class="why why--alt"><span aria-hidden="true">○</span> ${esc(status.note)}</p>` : ""}
      <dl>${rows.map(([k, v, span]) => `<div${span ? ' class="full"' : ""}><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join("")}</dl>
      <details open>
        <summary>Prompt</summary>
        <p class="prompt">${esc(e.prompt)}</p>
      </details>
    </div>
  </article>`;
}

const sections = GROUPS.map(([key, title]) => {
  const list = cards.filter((c) => c.group === key).sort((a, b) => order[a.status.key] - order[b.status.key]);
  if (!list.length) return "";
  const used = list.filter((c) => c.status.key === "used").length;
  return `
  <section id="${key}">
    <h2>${esc(title)} <small>${used} in game${list.length > used ? `, ${list.length - used} other` : ""}</small></h2>
    <div class="grid">${list.map(card).join("")}</div>
  </section>`;
}).join("");

const generatedAt = new Date().toISOString().slice(0, 16).replace("T", " ");
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Dominion of the Edge · Art contact sheet</title>
<style>
  :root {
    --bg: #07060d; --panel: #110f1c; --line: #2a2540; --ink: #ece6d6; --dim: #9a93ad;
    --amber: #ffb000; --used: #c8f560; --alt: #9ad1ff; --rej: #ff8fab;
    color-scheme: dark;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: radial-gradient(1200px 600px at 70% -10%, #1d1433 0%, transparent 60%), var(--bg);
    color: var(--ink); font: 15px/1.5 ui-sans-serif, -apple-system, "Segoe UI", system-ui, sans-serif;
  }
  .wrap { max-width: 1500px; margin: 0 auto; padding: 40px 28px 80px; }
  .mono { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
  .kicker { font: 600 12px/1 ui-monospace, "SF Mono", Menlo, monospace; letter-spacing: .28em; text-transform: uppercase; color: var(--amber); }
  h1 { margin: 10px 0 6px; font-size: clamp(28px, 4vw, 44px); letter-spacing: .04em; font-weight: 700; }
  .lede { margin: 0 0 22px; color: var(--dim); max-width: 760px; }
  .stats { display: flex; flex-wrap: wrap; gap: 10px; margin: 0 0 18px; padding: 0; list-style: none; }
  .stats li { border: 1px solid var(--line); background: var(--panel); padding: 8px 14px; border-radius: 4px; }
  .stats b { color: var(--amber); font-variant-numeric: tabular-nums; }
  nav { display: flex; flex-wrap: wrap; gap: 6px; position: sticky; top: 0; z-index: 2; padding: 10px 0; background: linear-gradient(var(--bg) 70%, transparent); }
  nav a { color: var(--ink); text-decoration: none; border: 1px solid var(--line); border-radius: 999px; padding: 5px 12px; font-size: 13px; }
  nav a:hover, nav a:focus-visible { border-color: var(--amber); color: var(--amber); outline: none; }
  .legend { display: flex; flex-wrap: wrap; gap: 14px; color: var(--dim); font-size: 13px; margin: 4px 0 8px; }
  section { margin-top: 36px; scroll-margin-top: 60px; }
  h2 { font-size: 20px; letter-spacing: .08em; text-transform: uppercase; border-bottom: 1px solid var(--line); padding-bottom: 8px; margin: 0 0 16px; }
  h2 small { font-size: 12px; color: var(--dim); letter-spacing: .04em; text-transform: none; margin-left: 8px; font-weight: 400; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px; }
  .card { display: flex; flex-direction: column; background: var(--panel); border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
  .card--wide { grid-column: span 2; }
  .card--rejected { border-style: dashed; border-color: color-mix(in oklab, var(--rej) 45%, var(--line)); }
  .card--rejected .shot img { opacity: .62; filter: saturate(.6); }
  .card--alt { border-style: dotted; }
  .shot { display: block; padding: 0; border: 0; background: #000; cursor: zoom-in; }
  .shot img { display: block; width: 100%; height: auto; aspect-ratio: auto; }
  .shot:focus-visible { outline: 2px solid var(--amber); outline-offset: -2px; }
  .body { padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 8px; }
  .body header { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }
  h3 { margin: 0; font: 600 13px/1.35 ui-monospace, "SF Mono", Menlo, monospace; word-break: break-all; }
  .badge { flex: none; font-size: 11px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; padding: 3px 8px; border-radius: 3px; border: 1px solid; white-space: nowrap; }
  .badge--used { color: var(--used); border-color: var(--used); }
  .badge--alt { color: var(--alt); border-color: var(--alt); border-style: dotted; }
  .badge--rejected { color: var(--rej); border-color: var(--rej); border-style: dashed; }
  .why { margin: 0; color: var(--rej); font-size: 13px; }
  .why--alt { color: var(--alt); }
  dl { margin: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 12px; font-size: 12px; }
  dl div { min-width: 0; }
  dl .full { grid-column: span 3; }
  dt { color: var(--dim); text-transform: uppercase; letter-spacing: .08em; font-size: 10px; }
  dd { margin: 0; font-family: ui-monospace, "SF Mono", Menlo, monospace; overflow-wrap: anywhere; }
  details { border-top: 1px solid var(--line); padding-top: 8px; }
  summary { cursor: pointer; color: var(--amber); font-size: 12px; letter-spacing: .1em; text-transform: uppercase; }
  .prompt { margin: 8px 0 0; font-size: 12.5px; line-height: 1.5; color: #d6cfe2; white-space: pre-wrap; }
  .tools { margin: 0 0 0 auto; }
  .tools button { font: inherit; font-size: 13px; color: var(--ink); background: var(--panel); border: 1px solid var(--line); border-radius: 999px; padding: 5px 12px; cursor: pointer; }
  .tools button:hover, .tools button:focus-visible { border-color: var(--amber); color: var(--amber); outline: none; }
  footer { margin-top: 48px; color: var(--dim); font-size: 13px; border-top: 1px solid var(--line); padding-top: 14px; }
  dialog { border: 1px solid var(--line); background: #000; padding: 0; max-width: 96vw; max-height: 94vh; }
  dialog::backdrop { background: rgba(4, 3, 10, .86); }
  dialog img { display: block; max-width: 96vw; max-height: 94vh; }
  @media (max-width: 640px) { .card--wide { grid-column: auto; } }
  @media print { nav { position: static; } details { display: block; } .card { break-inside: avoid; } }
</style>
</head>
<body>
<div class="wrap">
  <div class="kicker">Dominion of the Edge</div>
  <h1>Art contact sheet</h1>
  <p class="lede">Every image generated for the game with Workers AI, grouped by use. Click a picture to enlarge it. Each card shows the exact prompt and settings that were sent. Rejected takes stay on the sheet with the reason, so you can see what the model got wrong.</p>
  <ul class="stats">
    <li><b>${counts.total}</b> images</li>
    <li><b>${counts.used}</b> in game</li>
    <li><b>${counts.rejected}</b> rejected</li>
    <li><b>${(counts.seconds / 60).toFixed(1)}</b> min of generation</li>
    <li class="mono">${esc(models.join(", "))}</li>
  </ul>
  <div class="legend">
    <span><span aria-hidden="true">✓</span> In game: solid border</span>
    <span><span aria-hidden="true">○</span> Alternate: dotted border</span>
    <span><span aria-hidden="true">✕</span> Rejected: dashed border, dimmed</span>
  </div>
  <nav aria-label="Sections">${GROUPS.filter(([k]) => cards.some((c) => c.group === k))
    .map(([k, t]) => `<a href="#${k}">${esc(t)}</a>`)
    .join("")}<span class="tools"><button type="button" id="toggle-prompts" aria-pressed="true">Hide prompts</button></span></nav>
  ${sections}
  <footer>
    Previews are downscaled JPEGs embedded in this file; originals are in <span class="mono">art/raw/</span> and the game uses the WebP versions in <span class="mono">src/assets/art/</span>.
    Rebuild with <span class="mono">node scripts/contact-sheet.mjs</span>. Generated ${generatedAt} UTC.
  </footer>
</div>
<dialog id="zoom"><img alt=""></dialog>
<script>
  const dlg = document.getElementById("zoom");
  const big = dlg.querySelector("img");
  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest(".shot");
    if (btn) { big.src = btn.dataset.full; big.alt = btn.getAttribute("aria-label"); dlg.showModal(); return; }
    if (ev.target === dlg || ev.target === big) dlg.close();
  });
  const tog = document.getElementById("toggle-prompts");
  tog.addEventListener("click", () => {
    const show = tog.getAttribute("aria-pressed") !== "true";
    document.querySelectorAll(".card details").forEach((d) => { d.open = show; });
    tog.setAttribute("aria-pressed", String(show));
    tog.textContent = show ? "Hide prompts" : "Show prompts";
  });
</script>
</body>
</html>
`;

await writeFile(OUT, html);
const { size } = await stat(OUT);
console.log(`${path.relative(ROOT, OUT)}: ${cards.length} images, ${(size / 1024 / 1024).toFixed(1)} MB`);
if (process.argv.includes("--open")) execFileSync("open", [OUT]);
