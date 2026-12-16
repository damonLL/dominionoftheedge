// Checks that nothing private is about to be committed: API tokens, private keys,
// Turnstile keys, account and resource IDs in the Wrangler config, home-directory
// paths, and any strings you list in .public-denylist (gitignored, one per line).
//
//   node scripts/check-public.mjs            files that would be committed
//   node scripts/check-public.mjs --history  every commit, before publishing the repo
//
// Matches are printed masked, so running this never copies a secret into a log.
// Exits with 1 if anything is found.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const RULES = [
  { name: "private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: "Turnstile key (use a secret, not a file)", re: /0x4AAAAAAA?[A-Za-z0-9_-]{10,}/g },
  { name: "API token assignment", re: /\b(?:CLOUDFLARE_API_TOKEN|CF_API_TOKEN|CF_WORKERS_AI_TOKEN|CLOUDFLARE_API_KEY)\s*[=:]\s*["']?[A-Za-z0-9_-]{20,}/g },
  { name: "bearer token", re: /Bearer\s+[A-Za-z0-9_-]{30,}/g },
  { name: "home directory path", re: /\/(?:Users|home)\/[a-z][a-z0-9._-]+\//g },
];
// Only in Wrangler config: these pin a deployment to one account.
const CONFIG_RULES = [
  { name: "account_id in Wrangler config", re: /"?account_id"?\s*[:=]\s*"[0-9a-f]{32}"/g },
  { name: "resource ID in Wrangler config", re: /"(?:database_id|id|preview_id|zone_id)"\s*:\s*"[0-9a-f-]{32,36}"/g },
];
const BINARY = /\.(?:png|jpe?g|webp|gif|ico|woff2?|ttf|zip|pdf)$/i;
const SELF = "scripts/check-public.mjs";

const denylist = existsSync(".public-denylist")
  ? readFileSync(".public-denylist", "utf8")
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"))
      // Matched without regard to case, so "Smith" also catches "smith@example.com".
      .map((l) => l.toLowerCase())
  : [];

const mask = (s) => (s.length <= 8 ? "****" : `${s.slice(0, 6)}…(${s.length} chars)`);
const findings = [];

function scan(label, file, text) {
  const isConfig = /(^|\/)wrangler\.(jsonc?|toml)$/.test(file);
  const rules = file === SELF ? [] : isConfig ? [...RULES, ...CONFIG_RULES] : RULES;
  text.split("\n").forEach((line, i) => {
    const lower = line.toLowerCase();
    for (const rule of rules) {
      for (const m of line.matchAll(rule.re)) findings.push(`${label}:${i + 1}  ${rule.name}  ${mask(m[0])}`);
    }
    for (const s of denylist) if (lower.includes(s)) findings.push(`${label}:${i + 1}  listed in .public-denylist  ${mask(s)}`);
  });
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30 });

if (process.argv.includes("--history")) {
  for (const commit of git("rev-list", "--all").trim().split("\n").filter(Boolean)) {
    const files = git("ls-tree", "-r", "--name-only", commit).trim().split("\n");
    for (const file of files) {
      if (BINARY.test(file)) continue;
      scan(`${commit.slice(0, 7)}:${file}`, file, git("show", `${commit}:${file}`));
    }
    const meta = git("show", "-s", "--format=%an <%ae>%n%cn <%ce>%n%B", commit);
    scan(`${commit.slice(0, 7)} (author, committer, message)`, "", meta);
  }
} else {
  const files = git("ls-files", "-co", "--exclude-standard").trim().split("\n").filter(Boolean);
  for (const file of files) {
    if (BINARY.test(file) || !existsSync(file)) continue;
    scan(file, file, readFileSync(file, "utf8"));
  }
}

const unique = [...new Set(findings)];
if (unique.length) {
  console.error(`Found ${unique.length} thing(s) that shouldn't be public:\n`);
  for (const f of unique) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`Nothing private found${denylist.length ? ` (also checked ${denylist.length} strings from .public-denylist)` : ""}.`);
