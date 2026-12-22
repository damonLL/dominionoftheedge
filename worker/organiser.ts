import { Hono } from "hono";
import { html } from "hono/html";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import { SQL } from "./sql";
import { countGuard, sameOrigin } from "./defence";
import { costSeries, renderCosts } from "./costs";

export const organiser = new Hono<{ Bindings: Env }>();

// #region snippet:organiser-access
// Both the form and the action live at the same protected path.
organiser.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  // A same-origin form POST must preserve Origin for the check below.
  c.header("Referrer-Policy", "same-origin");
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
  if (c.req.method === "POST" && !sameOrigin(c.req.raw, true)) {
    return c.text("Submit the form from this site.", 403);
  }
  await next();
});
// #endregion

organiser.get("/", async (c) => {
  if (c.req.query("view") === "costs") {
    const now = Date.now();
    const start = new Date(now - 6 * 86400000).toISOString().slice(0, 10);
    const [saved, ai] = await Promise.all([
      c.env.DB.prepare(SQL.costDays).bind(start).all<{ day: string; collected_at: number; metrics: string }>(),
      c.env.DB.prepare(SQL.aiCosts).bind(start).all<{ day: string; neurons: number; turns: number }>(),
    ]);
    return c.html(renderCosts(costSeries(now, saved.results, ai.results)));
  }
  const { results } = await c.env.DB.prepare(SQL.registrations).all<{ id: string; name: string; size: number; entered: number }>();
  return c.html(html`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Open registration | Dominion of the Edge</title>
<style>
  body{margin:8vh auto;padding:0 5vw;max-width:34rem;background:#070b16;color:#efe4cf;font:17px/1.5 system-ui,sans-serif}
  a,small{color:#ffb547}small{font:14px monospace;letter-spacing:.12em}h1{border-bottom:1px solid #ffb547;padding-bottom:.6em}
  label{display:block;margin:1rem 0}input,select,button{box-sizing:border-box;display:block;width:100%;color:inherit;background:#121a30;padding:.65em;font:inherit;border:1px solid #75603d}
  button{background:#ffb547;color:#070b16;cursor:pointer;font-weight:700}
</style>
<main><small>06 / ORGANISER</small><p><a href="/api/organiser?view=costs">Daily costs</a> · <a href="/tournaments">All tournaments</a></p><h1>Open registration</h1>
<form method="post">
  <label>Tournament name<input name="name" required maxlength="48" placeholder="Rim Cup"></label>
  <label>Commanders<select name="size"><option>4</option><option>8</option></select></label>
  <label>Rounds per match<input type="number" required name="rounds" min="2" max="12" value="6"></label>
  <label>Minutes per round<input type="number" required name="minutes" min="1" max="1440" value="60"></label>
  <p>The draw is public. The last entry starts the clocks. In a draw the earlier entrant advances.</p>
  <button>Open registration</button>
</form>
<h2>Waiting for commanders</h2>
${results.length ? results.map((t) => html`<details><summary>${t.name} · ${t.entered}/${t.size}</summary>
  <p><a href="/tournaments/${t.id}">View bracket</a></p>
  <form method="post"><input type="hidden" name="cancel" value="${t.id}">
    <label><input style="display:inline;width:auto" name="confirm" type="checkbox" required> Cancel this tournament permanently before it starts</label>
    <button>Cancel registration</button>
  </form></details>`) : html`<p>No open registrations.</p>`}
</main></html>`);
});

const settings = z.object({
  name: z.string().trim().min(1).max(48).regex(/^[\p{L}\p{N} .'-]+$/u),
  size: z.enum(["4", "8"]),
  rounds: z.coerce.number().int().min(2).max(12),
  minutes: z.coerce.number().int().min(1).max(1440),
});

organiser.post("/", async (c) => {
  const form = await c.req.parseBody();
  if ("cancel" in form) {
    const cancel = z.object({ cancel: z.uuid(), confirm: z.literal("on") }).safeParse(form);
    if (!cancel.success) return c.text("Confirm cancellation on the organiser page.", 400);
    const result = await c.env.DB.prepare(SQL.cancelRegistration).bind(cancel.data.cancel).run();
    if (!result.meta.changes) return c.text("This tournament is no longer open for registration.", 409);
    countGuard(c.env, "registration_cancelled");
    return c.redirect("/api/organiser", 303);
  }
  const parsed = settings.safeParse(form);
  if (!parsed.success) return c.text("Check the settings. Use letters, numbers, spaces, periods, apostrophes or hyphens in the name.", 400);
  const { name, size, rounds, minutes } = parsed.data;
  const id = crypto.randomUUID();
  await c.env.DB.prepare(SQL.createTournament).bind(id, name, Number(size), rounds, minutes, new URL(c.req.url).origin, Date.now()).run();
  return c.redirect(`/tournaments/${id}`, 303);
});
