// Chapter 3: rate limits, from the Workers Rate Limiting binding.
//
// Cloudflare's DDoS protection and the zone's WAF rules stop floods before they
// reach the Worker. These limits are for the requests that get through but cost
// something: each sign-up, email and match is real work, so one IP address can
// only ask for so many per minute. The numbers live in wrangler.jsonc as defaults
// and in .env for a real deployment (see vite.config.ts).

import type { Tracer } from "./trace";

// #region snippet:limits-weights
/** How much each kind of request counts. Anything else that changes something counts 1. */
const WEIGHTS: [method: string, path: RegExp, weight: number][] = [
  ["POST", /^\/api\/players$/, 10], // a new player
  ["POST", /^\/api\/me\/email$/, 10], // sends a confirmation email
  ["DELETE", /^\/api\/me$/, 5],
  ["POST", /^\/api\/matches$/, 3], // a new Durable Object
];

export function weightOf(method: string, path: string): number {
  return WEIGHTS.find(([m, p]) => m === method && p.test(path))?.[2] ?? 1;
}

/**
 * Counts a request against this IP address's allowance. Counts are kept per
 * Cloudflare location and are approximate, which is fine for slowing a script down.
 * Returns false when the IP is over its limit.
 */
export async function withinApiLimit(env: Env, ip: string, method: string, path: string, trace: Tracer): Promise<boolean> {
  const delta = weightOf(method, path);
  const { success } = await env.API_LIMIT.limit({ key: `ip:${ip}`, delta });
  trace.step("Rate limit", success ? "Under this address's limit" : "Over this address's limit", `this request counts ${delta}`);
  return success;
}
// #endregion

/** Emailed orders, counted per sender, so one mailbox can't keep a match's Durable Object busy. */
export async function withinMailLimit(env: Env, sender: string): Promise<boolean> {
  const { success } = await env.MAIL_LIMIT.limit({ key: `mail:${sender}` });
  return success;
}
