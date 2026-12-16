import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
import { snippets } from "./tools/snippets.ts";

// The Cloudflare Vite plugin runs worker/index.ts inside the real Workers
// runtime (workerd) during `vite dev`, so local behaviour matches production.
// snippets() serves the code excerpts shown in the "Under the hood" view.
export default defineConfig(({ command, mode }) => {
  // Settings for your own deployment, from .env (never committed).
  // Only VITE_* variables ever reach the browser bundle, so nothing here leaks into it.
  const env = loadEnv(mode, process.cwd(), "");

  // Optional custom domains:
  //   DOE_CUSTOM_DOMAINS=example.com,www.example.com
  // Each one becomes a Custom Domain: Cloudflare creates the DNS record and the TLS
  // certificate and points the hostname at this Worker. The zone must be on your account.
  // With custom domains set, the workers.dev URL is turned off. Without them, the game
  // is served on your workers.dev subdomain.
  const domains = (env.DOE_CUSTOM_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);

  // Chapter 3, optional: the domain for turn reports and orders by email.
  //   DOE_EMAIL_DOMAIN=example.com
  // It becomes the EMAIL_DOMAIN variable, and `addresses` makes `wrangler deploy` create an
  // Email Routing rule that sends orders@example.com to this Worker. The domain needs Email
  // Sending and Email Routing turned on (docs/03-play-by-mail.md).
  const emailDomain = (env.DOE_EMAIL_DOMAIN ?? "").trim();

  // Chapter 3, optional: your own rate limits (requests per minute), kept out of the repo.
  //   DOE_RATE_LIMIT_API=60
  //   DOE_RATE_LIMIT_MAIL=10
  // Only builds (npm run deploy) use them. `npm run dev` keeps the defaults in
  // wrangler.jsonc, which each test script in scripts/ stays under. Leave a minute
  // between scripts: the limit counts all of them together.
  const limits: Record<string, number> = {};
  for (const [binding, value] of [
    ["API_LIMIT", env.DOE_RATE_LIMIT_API],
    ["MAIL_LIMIT", env.DOE_RATE_LIMIT_MAIL],
  ] as const) {
    const n = Number(value);
    if (command === "build" && value && Number.isInteger(n) && n > 0) limits[binding] = n;
  }

  return {
    plugins: [
      react(),
      cloudflare({
        config: (config) => {
          if (domains.length) config.routes = domains.map((pattern) => ({ pattern, custom_domain: true }));
          if (emailDomain) {
            config.vars = { ...config.vars, EMAIL_DOMAIN: emailDomain };
            config.addresses = [`orders@${emailDomain}`];
          }
          config.ratelimits = config.ratelimits.map((r) =>
            limits[r.name] ? { ...r, simple: { ...r.simple, limit: limits[r.name]! } } : r,
          );
        },
      }),
      snippets(),
    ],
  };
});
