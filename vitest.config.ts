import { defineConfig } from "vitest/config";

// The engine, the match rules, the player and history helpers and the tools use
// no Cloudflare APIs, so their tests run in Node. The Durable Object, D1, KV and
// Turnstile are covered end to end by scripts/smoke-match.mjs and
// scripts/smoke-players.mjs against `npm run dev`.
export default defineConfig({
  test: {
    include: ["engine/test/**/*.test.ts", "worker/test/**/*.test.ts", "tools/test/**/*.test.ts"],
    environment: "node",
  },
});
