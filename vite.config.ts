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
    ["CREATE_CHECK", env.DOE_CREATE_CHECK],
  ] as const) {
    const n = Number(value);
    if (command === "build" && value && Number.isInteger(n) && n > 0) limits[binding] = n;
  }

  // Chapter 4, optional: the AI commanders' model, AI Gateway and daily allowance.
  //   DOE_AI_MODEL=@cf/meta/llama-3.3-70b-instruct-fp8-fast   (empty: no model, the rules commander plays)
  //   DOE_AI_GATEWAY=my-gateway                                (a gateway you created; "none" skips the gateway)
  //   DOE_AI_DAILY_TURNS=200                                   (model calls per day, UTC; 0 turns the model off)
  // The model and gateway apply to `npm run dev` too, since Workers AI always runs on
  // Cloudflare. The daily allowance, like the rate limits, only applies to builds.
  // Because Workers AI has no local version, the dev server needs `wrangler login` to start.
  // With the model off it leaves the binding out, so it runs without a Cloudflare account.
  const ai: Record<string, string> = {};
  if (env.DOE_AI_MODEL !== undefined) ai.AI_MODEL = env.DOE_AI_MODEL.trim();
  const noModelInDev = command === "serve" && ai.AI_MODEL === "";
  if (env.DOE_AI_GATEWAY?.trim()) ai.AI_GATEWAY = env.DOE_AI_GATEWAY.trim() === "none" ? "" : env.DOE_AI_GATEWAY.trim();
  const turns = Number(env.DOE_AI_DAILY_TURNS);
  if (command === "build" && env.DOE_AI_DAILY_TURNS && Number.isInteger(turns) && turns >= 0) ai.AI_DAILY_TURNS = String(turns);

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
          config.vars = {
            ...config.vars, ...ai,
            ACCESS_ISSUER: (env.DOE_ACCESS_ISSUER ?? "").trim().replace(/\/$/, ""),
            ACCESS_AUD: (env.DOE_ACCESS_AUD ?? "").trim(),
          };
          if (noModelInDev) delete config.ai;
          config.ratelimits = config.ratelimits.map((r) =>
            limits[r.name] ? { ...r, simple: { ...r.simple, limit: limits[r.name]! } } : r,
          );
        },
      }),
      snippets(),
    ],
  };
});
