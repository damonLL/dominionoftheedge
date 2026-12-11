// The Worker: a thin router in front of the match Durable Objects and the data.
//
// Chapter 0 kept the game in the browser, and any player could edit it.
// From Chapter 1 every match lives in its own Durable Object (worker/match.ts).
// Chapter 2 adds players and history in D1, maps and the leaderboard in KV,
// and Turnstile on sign-up. The Worker validates requests and forwards them.

import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { FACTIONS } from "../engine";
import { createMatchSchema, joinSchema, signUpSchema } from "./schemas";
import { Tracer } from "./trace";
import type { RpcResult } from "./match";
import type {
  HistoryEntry,
  HistoryResponse,
  Leaderboard,
  LeaderboardResponse,
  LeaderboardRow,
  MapResponse,
  MeResponse,
  SignOutResponse,
  SignUpResponse,
} from "../shared/api";
import { DEFAULT_MAP, loadMap } from "./maps";
import { LEADERBOARD_KEY } from "./history";
import { SESSION_COOKIE, SESSION_MAX_AGE, SignUpError, checkCallsign, endSession, playerForSession, signUp, verifyTurnstile } from "./players";
import { SQL } from "./sql";
import { MATCH_CODE, type CreateMatchResponse, type JoinResponse, type LobbyResponse } from "../shared/match";

export { Match } from "./match";

type AppEnv = { Bindings: Env; Variables: { trace: Tracer } };

const app = new Hono<AppEnv>().basePath("/api");

// A Tracer per request, recording which services handled it.
app.use("*", async (c, next) => {
  const trace = new Tracer(c.req.raw);
  trace.step("Worker", `${c.req.method} ${c.req.path}`, "routed by Hono");
  c.set("trace", trace);
  await next();
});

// Never read an unbounded body into memory.
app.use(
  "*",
  bodyLimit({
    maxSize: 64 * 1024,
    onError: (c) => c.json({ error: "Request body is larger than 64 KB" }, 413),
  }),
);

// #region snippet:worker-map
app.get("/map", async (c) => {
  const trace = c.get("trace");
  const map = await loadMap(c.env, DEFAULT_MAP, trace);
  trace.step("Worker", `Sending ${map.name}`, `${map.systems.length} systems, ${map.lanes.length} hyperlanes`);
  c.header("Cache-Control", "public, max-age=60");
  return c.json({ map, factions: FACTIONS, trace: trace.finish() } satisfies MapResponse);
});
// #endregion

// #region snippet:worker-create
// Create a match: pick a fresh code and ask that code's Durable Object to set it up.
app.post("/matches", async (c) => {
  const trace = c.get("trace");
  const body = await parseBody(c.req.raw, createMatchSchema);
  trace.step("Worker", "Validated request with zod", `${body.mode} match, ${body.factions.length} factions`);
  const player = await playerForSession(c.env, getCookie(c, SESSION_COOKIE), trace);
  // The match keeps this copy of the map, so publishing a new version later can't change it mid-game.
  const map = await loadMap(c.env, DEFAULT_MAP, trace);

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    // getByName always reaches the same object for the same name, from anywhere in the world.
    const stub = c.env.MATCH.getByName(code);
    const res = await trace.timeAsync("Durable Object", `Called match ${code}`, async () => await stub.create(body, code, map, player), (r) =>
      r.ok ? "RPC: create()" : r.error,
    );
    if (res.ok) {
      trace.add(res.steps);
      return c.json({ code, token: res.token, view: res.view, trace: trace.finish() } satisfies CreateMatchResponse);
    }
    if (res.status !== 409) return fail(c, res);
  }
  throw new HTTPException(503, { message: "Couldn't find a free match code; try again" });
});
// #endregion

// #region snippet:worker-lobby
// Public lobby information for the join screen.
app.get("/matches/:code", async (c) => {
  const trace = c.get("trace");
  const code = matchCode(c.req.param("code"));
  const lobby = await trace.timeAsync("Durable Object", `Called match ${code}`, () => c.env.MATCH.getByName(code).lobby(), () => "RPC: lobby()");
  if (!lobby) throw new HTTPException(404, { message: `No match with code ${code}` });
  return c.json({ lobby, trace: trace.finish() } satisfies LobbyResponse);
});
// #endregion

// #region snippet:worker-join
// Take an open seat. Returns the seat token the browser keeps for reconnecting.
app.post("/matches/:code/join", async (c) => {
  const trace = c.get("trace");
  const code = matchCode(c.req.param("code"));
  const body = await parseBody(c.req.raw, joinSchema);
  trace.step("Worker", "Validated request with zod", FACTIONS[body.faction].short);
  const player = await playerForSession(c.env, getCookie(c, SESSION_COOKIE), trace);
  const res = await trace.timeAsync("Durable Object", `Called match ${code}`, async () =>
    await c.env.MATCH.getByName(code).join(body.faction, body.commander, player),
  );
  if (!res.ok) return fail(c, res);
  trace.add(res.steps);
  return c.json({ token: res.token, trace: trace.finish() } satisfies JoinResponse);
});
// #endregion

// #region snippet:worker-socket
// The live connection. The Worker checks the request, then hands it to the
// Durable Object, which accepts the WebSocket and holds it from then on.
app.get("/matches/:code/socket", async (c) => {
  const code = matchCode(c.req.param("code"));
  if (c.req.header("Upgrade")?.toLowerCase() !== "websocket") {
    throw new HTTPException(426, { message: "This endpoint expects a WebSocket upgrade" });
  }
  if (!c.req.query("token")) throw new HTTPException(401, { message: "A seat token is required" });
  return c.env.MATCH.getByName(code).fetch(c.req.raw);
});
// #endregion

// --- Chapter 2: players, history and the leaderboard --------------------------

// Who this browser is signed in as, plus the public Turnstile site key for the sign-up form.
app.get("/me", async (c) => {
  const trace = c.get("trace");
  const player = await playerForSession(c.env, getCookie(c, SESSION_COOKIE), trace);
  c.header("Cache-Control", "private, no-store");
  const turnstileSiteKey = c.env.TURNSTILE_SITE_KEY && c.env.TURNSTILE_SECRET_KEY ? c.env.TURNSTILE_SITE_KEY : null;
  return c.json({ player, turnstileSiteKey, trace: trace.finish() } satisfies MeResponse);
});

// #region snippet:worker-signup
// Sign up: check the callsign, check Turnstile, then create the player and a session.
app.post("/players", async (c) => {
  const trace = c.get("trace");
  // Only possible locally without a .dev.vars file: deployed Workers can't ship without both keys.
  if (!c.env.TURNSTILE_SITE_KEY || !c.env.TURNSTILE_SECRET_KEY) {
    throw new HTTPException(503, { message: "Sign-up is off on this server because it has no Turnstile keys. Guests can still play." });
  }
  const body = await parseBody(c.req.raw, signUpSchema);
  const check = checkCallsign(body.callsign);
  if (!check.ok) throw new HTTPException(400, { message: check.error });
  trace.step("Worker", "Checked the callsign", check.callsign);

  try {
    const ip = c.req.header("CF-Connecting-IP") ?? null;
    await trace.timeAsync("Turnstile", "Verified the Turnstile token", () => verifyTurnstile(c.env, body.turnstile, ip, new URL(c.req.url).hostname), () =>
      "siteverify accepted it",
    );
    const { player, token } = await trace.timeAsync("D1", "Created the player and a session", () => signUp(c.env, check.callsign, check.key), () =>
      "one batch, two inserts",
    );
    // HttpOnly: page scripts can't read it. Secure: HTTPS only. SameSite=Lax: other sites can't send it with a POST.
    setCookie(c, SESSION_COOKIE, token, { httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge: SESSION_MAX_AGE });
    trace.step("Worker", "Set the session cookie", "HttpOnly, Secure, SameSite=Lax");
    log({ event: "player_signed_up", player: player.id });
    return c.json({ player, trace: trace.finish() } satisfies SignUpResponse);
  } catch (err) {
    if (err instanceof SignUpError) throw new HTTPException(err.status, { message: err.message });
    throw err;
  }
});
// #endregion

app.delete("/session", async (c) => {
  const trace = c.get("trace");
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await endSession(c.env, token, trace);
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
  trace.step("Worker", "Cleared the session cookie");
  return c.json({ trace: trace.finish() } satisfies SignOutResponse);
});

// #region snippet:worker-leaderboard
// The leaderboard is read from KV, where the Durable Objects publish it. D1 is only asked if KV is empty.
app.get("/leaderboard", async (c) => {
  const trace = c.get("trace");
  const published = await trace.timeAsync(
    "KV",
    `Read ${LEADERBOARD_KEY}`,
    () => c.env.CONTENT.get<Leaderboard>(LEADERBOARD_KEY, { type: "json", cacheTtl: 60 }),
    (v) => (v ? `published ${Math.round((Date.now() - (v.publishedAt ?? 0)) / 1000)} s ago` : "nothing published yet"),
  );
  if (published) return c.json({ leaderboard: published, source: "kv", trace: trace.finish() } satisfies LeaderboardResponse);

  const { results } = await trace.timeAsync("D1", "Ran the leaderboard query", () => c.env.DB.prepare(SQL.leaderboard).all<LeaderboardRow>(), (r) =>
    `${r.results.length} commanders`,
  );
  return c.json({ leaderboard: { rows: results, publishedAt: null }, source: "d1", trace: trace.finish() } satisfies LeaderboardResponse);
});
// #endregion

// The signed-in player's last 20 finished matches, straight from D1.
app.get("/me/matches", async (c) => {
  const trace = c.get("trace");
  const player = await playerForSession(c.env, getCookie(c, SESSION_COOKIE), trace);
  if (!player) throw new HTTPException(401, { message: "Sign in to see your matches" });
  const { results } = await trace.timeAsync(
    "D1",
    "Read your last 20 matches",
    () => c.env.DB.prepare(SQL.history).bind(player.id).all<Omit<HistoryEntry, "others"> & { others: string }>(),
    (r) => `${r.results.length} matches, ${r.meta.rows_read} rows read`,
  );
  const matches = results.map((r) => ({ ...r, others: JSON.parse(r.others) as HistoryEntry["others"] }));
  c.header("Cache-Control", "private, no-store");
  return c.json({ matches, trace: trace.finish() } satisfies HistoryResponse);
});

app.notFound((c) => c.json({ error: `No API route for ${c.req.method} ${c.req.path}` }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  log({ event: "unhandled_error", message: err.message, stack: err.stack });
  return c.json({ error: "Something went wrong on the server" }, 500);
});

function fail(c: Context<AppEnv>, res: Extract<RpcResult<object>, { ok: false }>) {
  return c.json({ error: res.error }, res.status);
}

// Codes skip 0, O, 1 and I so they're easy to read out loud.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newCode(): string {
  return [...crypto.getRandomValues(new Uint8Array(6))].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}

// Check the code here so a bad one never costs a Durable Object request.
function matchCode(raw: string): string {
  const code = raw.toUpperCase();
  if (!MATCH_CODE.test(code)) throw new HTTPException(400, { message: "Match codes are 6 letters and digits" });
  return code;
}

async function parseBody<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    throw new HTTPException(400, { message: "Request body must be JSON" });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new HTTPException(400, { message: z.prettifyError(parsed.error) });
  return parsed.data;
}

// Structured JSON logs are searchable in Workers Logs (enabled in wrangler.jsonc).
function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify(fields));
}

export default app;
