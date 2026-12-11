import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";
import { snippets } from "./tools/snippets.ts";

// The Cloudflare Vite plugin runs worker/index.ts inside the real Workers
// runtime (workerd) during `vite dev`, so local behaviour matches production.
// snippets() serves the code excerpts shown in the "Under the hood" view.
export default defineConfig(({ mode }) => {
  // Optional custom domains for your own deployment, from .env (never committed):
  //   DOE_CUSTOM_DOMAINS=example.com,www.example.com
  // Each one becomes a Custom Domain: Cloudflare creates the DNS record and the TLS
  // certificate and points the hostname at this Worker. The zone must be on your account.
  // With custom domains set, the workers.dev URL is turned off. Without them, the game
  // is served on your workers.dev subdomain.
  // Only VITE_* variables ever reach the browser bundle, so nothing here leaks into it.
  const domains = (loadEnv(mode, process.cwd(), "").DOE_CUSTOM_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim())
    .filter(Boolean);

  return {
    plugins: [
      react(),
      cloudflare(domains.length ? { config: { routes: domains.map((pattern) => ({ pattern, custom_domain: true })) } } : {}),
      snippets(),
    ],
  };
});
