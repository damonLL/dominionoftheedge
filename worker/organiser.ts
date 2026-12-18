import { Hono } from "hono";
import { html } from "hono/html";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { SQL } from "./sql";

export const organiser = new Hono<{ Bindings: Env }>();

// #region snippet:organiser-access
// Both the form and the action live at the same protected path.
organiser.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  const { ACCESS_ISSUER: issuer, ACCESS_AUD: audience } = c.env;
  const token = c.req.header("Cf-Access-Jwt-Assertion");
  if (!token || !audience || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)) {
    return c.text("Organiser sign-in required.", 403);
  }
  try {
    const keys = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    await jwtVerify(token, keys, { issuer, audience, algorithms: ["RS256"], requiredClaims: ["exp"] });
  } catch {
    return c.text("Organiser sign-in required.", 403);
  }
  if (c.req.method === "POST" && c.req.header("Origin") !== new URL(c.req.url).origin) {
    return c.text("Submit the form from this site.", 403);
  }
  await next();
});
// #endregion

organiser.get("/", (c) => c.html(html`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Open registration | Dominion of the Edge</title>
<style>
  body{margin:8vh auto;padding:0 5vw;max-width:34rem;background:#070b16;color:#efe4cf;font:17px/1.5 system-ui,sans-serif}
  a,small{color:#ffb547}small{font:14px monospace;letter-spacing:.12em}h1{border-bottom:1px solid #ffb547;padding-bottom:.6em}
  label{display:block;margin:1rem 0}input,select,button{box-sizing:border-box;display:block;width:100%;color:inherit;background:#121a30;padding:.65em;font:inherit;border:1px solid #75603d}
  button{background:#ffb547;color:#070b16;cursor:pointer;font-weight:700}
</style>
<main><small>05 / CITADEL · ORGANISER</small><h1>Open registration</h1>
<form method="post">
  <label>Tournament name<input name="name" required maxlength="48" placeholder="Rim Cup"></label>
  <label>Commanders<select name="size"><option>4</option><option>8</option></select></label>
  <label>Rounds per match<input type="number" required name="rounds" min="2" max="12" value="6"></label>
  <label>Minutes per round<input type="number" required name="minutes" min="1" max="1440" value="60"></label>
  <p>The draw is public. The last entry starts the clocks. In a draw the earlier entrant advances.</p>
  <button>Open registration</button>
</form><p><a href="/tournaments">All tournaments</a></p></main></html>`));

const settings = z.object({
  name: z.string().trim().min(1).max(48).regex(/^[\p{L}\p{N} .'-]+$/u),
  size: z.enum(["4", "8"]),
  rounds: z.coerce.number().int().min(2).max(12),
  minutes: z.coerce.number().int().min(1).max(1440),
});

organiser.post("/", async (c) => {
  const parsed = settings.safeParse(await c.req.parseBody());
  if (!parsed.success) return c.text("Check the settings. Use letters, numbers, spaces, periods, apostrophes or hyphens in the name.", 400);
  const { name, size, rounds, minutes } = parsed.data;
  const id = crypto.randomUUID();
  await c.env.DB.prepare(SQL.createTournament).bind(id, name, Number(size), rounds, minutes, new URL(c.req.url).origin, Date.now()).run();
  return c.redirect(`/tournaments/${id}`, 303);
});
