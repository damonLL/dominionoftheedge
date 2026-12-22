import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, expect, it, vi } from "vitest";
import { organiser } from "../organiser";

const issuer = "https://example.cloudflareaccess.com";
const origin = "https://game.example";
const keys = await generateKeyPair("RS256");
const publicKey = await exportJWK(keys.publicKey);
const empty = { all: async () => ({ results: [] }) };
const env = { ACCESS_ISSUER: issuer, ACCESS_AUD: "organisers", DB: { prepare: () => ({ ...empty, bind: () => empty }) } };
afterEach(() => vi.unstubAllGlobals());

async function sign(aud = "organisers", iss = issuer, exp = "5m") {
  return new SignJWT({}).setProtectedHeader({ alg: "RS256" }).setIssuer(iss).setAudience(aud).setExpirationTime(exp).sign(keys.privateKey);
}

it("requires a signed, current token for this application on the form and the action", async () => {
  const fetchKeys = vi.fn(async () => Response.json({ keys: [publicKey] }));
  vi.stubGlobal("fetch", fetchKeys);
  const valid = await sign();
  const get = (token: string) => organiser.request(origin, { headers: { "Cf-Access-Jwt-Assertion": token } }, env);
  for (const token of ["", "invalid", await sign("elsewhere"), await sign("organisers", "https://elsewhere.example"), await sign("organisers", issuer, "0s")]) {
    expect((await get(token)).status).toBe(403);
  }
  const page = await get(valid);
  expect(page.status).toBe(200);
  expect(await page.text()).toContain("Open registration");
  const costs = `${origin}/?view=costs`;
  expect((await organiser.request(costs, {}, env)).status).toBe(403);
  const report = await organiser.request(costs, { headers: { "Cf-Access-Jwt-Assertion": valid } }, env);
  expect(report.headers.get("Cache-Control")).toContain("no-store");
  expect(await report.text()).toContain("Daily costs");
  const run = vi.fn(async () => ({}));
  const bind = vi.fn(() => ({ run }));
  const submit = (site: string, token: string, size = "6") => organiser.request(origin, {
    method: "POST", headers: { Origin: site, "Cf-Access-Jwt-Assertion": token },
    body: new URLSearchParams({ name: "Rim Cup", size, minutes: "60", rounds: "6" }),
  }, { ...env, DB: { prepare: () => ({ bind }) } });
  expect((await submit(origin, "")).status).toBe(403);
  expect((await submit("https://elsewhere.example", valid)).status).toBe(403);
  expect((await submit(origin, valid)).status).toBe(400);
  expect(run).not.toHaveBeenCalled();
  const response = await submit(origin, valid, "4");
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toMatch(/^\/tournaments\/[a-f0-9-]{36}$/);
  expect(bind).toHaveBeenCalledWith(expect.any(String), "Rim Cup", 4, 6, 60, origin, expect.any(Number));
  expect(run).toHaveBeenCalledOnce();
});
