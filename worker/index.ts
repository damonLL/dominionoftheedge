// The Worker: a thin router in front of the match Durable Objects and the data.
//
// Chapter 0 kept the game in the browser, and any player could edit it.
// From Chapter 1 every match lives in its own Durable Object (worker/match.ts).
// Chapter 2 adds players and history in D1, maps and the leaderboard in KV,
// and Turnstile on sign-up. The Worker validates requests and forwards them.
// Chapter 3 adds email addresses, replays from R2, rate limits, and two more
// handlers next to fetch: queue() sends email, and email() takes emailed orders.

import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { FACTIONS } from "../engine";
import { confirmEmailSchema, createMatchSchema, joinSchema, setEmailSchema, signUpSchema } from "./schemas";
import { Tracer } from "./trace";
import type { RpcResult } from "./match";
import type {
  ConfirmEmailResponse,
  DoneResponse,
  EmailResponse,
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
import { SESSION_COOKIE, SESSION_MAX_AGE, SignUpError, checkCallsign, deletePlayer, endSession, playerForSession, signUp, verifyTurnstile } from "./players";
import { AddressError, confirmEmail, emailStatus, removeEmail, setEmail, unsubscribe } from "./addresses";
import { replayKey } from "./archive";
import { receiveOrders } from "./inbox";
import { withinApiLimit } from "./limits";
import { deliverMail, type MailMessage } from "./mail";
import { SQL } from "./sql";
import { newCode, randomToken, sha256 } from "./crypto";
import { countGuard, GUEST_COOKIE, reserveLobby, sameOrigin, socketToken } from "./defence";
import { publicBracket, readBracket } from "./tournaments";
import { organiser } from "./organiser";
import type { TournamentList, TournamentResponse } from "../shared/tournament";
import { MATCH_CODE, type CreateMatchResponse, type JoinResponse, type LobbyResponse } from "../shared/match";

export { Match } from "./match";
export { TournamentWorkflow } from "./tournament-workflow";
// Chapter 4: the AI commanders' Agent class. Durable Object classes are exported from the entry point.
export { Commander } from "./commander";

type AppEnv = { Bindings: Env; Variables: { trace: Tracer } };

const app = new Hono<AppEnv>().basePath("/api");

// A Tracer per request, recording which services handled it.
app.use("*", async (c, next) => {
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "no-referrer");
  c.header("X-Frame-Options", "DENY");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  c.header("Cache-Control", "private, no-store");
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && !sameOrigin(c.req.raw)) {
    return c.json({ error: "Submit changes from the game site." }, 403);
  }
  const trace = new Tracer(c.req.raw);
  trace.step("Worker", `${c.req.method} ${c.req.path}`, "routed by Hono");
  c.set("trace", trace);
  await next();
});

// #region snippet:worker-limit
// Chapter 3: anything that changes something counts against the caller's IP address.
// Reads aren't counted here: the zone's WAF rate limiting rule covers floods of those.
app.use("*", async (c, next) => {
  if (c.req.method === "GET" || c.req.method === "HEAD") return next();
  const ip = c.req.header("CF-Connecting-IP") ?? "local";
  if (!(await withinApiLimit(c.env, ip, c.req.method, c.req.path, c.get("trace")))) {
    countGuard(c.env, "api_busy");
    c.header("Retry-After", "60");
    return c.json({ error: "Too many requests from your address. Wait a minute and try again." }, 429);
  }
  await next();
});
// #endregion

// Never read an unbounded body into memory.
app.use(
  "*",
  bodyLimit({
    maxSize: 64 * 1024,
    onError: (c) => c.json({ error: "Request body is larger than 64 KB" }, 413),
  }),
);

// Count reports without parsing, logging or retaining the document and blocked URLs.
app.post("/policy-report", (c) => {
  if (c.req.header("Content-Type")?.startsWith("application/csp-report")) countGuard(c.env, "policy_report");
  return c.body(null, 204);
});

// #region snippet:worker-map
app.get("/map", async (c) => {
  const trace = c.get("trace");
  const map = await loadMap(c.env, DEFAULT_MAP, trace);
  trace.step("Worker", `Sending ${map.name}`, `${map.systems.length} systems, ${map.lanes.length} hyperlanes`);
  c.header("Cache-Control", "public, max-age=60");
  return c.json({ map, factions: FACTIONS, trace: trace.finish() } satisfies MapResponse);
});
// #endregion

// #region snippet:worker-check
// The ordinary API limit still applies. Only a burst of starts needs a widget.
async function checkStart(c: Context<AppEnv>, token?: string) {
  const ip = c.req.header("CF-Connecting-IP") ?? null;
  const trace = c.get("trace");
  const allowed = await c.env.CREATE_CHECK.limit({ key: ip ?? "local" });
  trace.step("Rate limit", "Checked recent match starts", allowed.success ? "no extra check needed" : "additional check required");
  if (allowed.success) return;
  if (!c.env.TURNSTILE_SITE_KEY || !c.env.TURNSTILE_SECRET_KEY) {
    throw new HTTPException(429, { message: "Wait a minute before starting another match." });
  }
  if (!token) {
    countGuard(c.env, "check_needed");
    return c.json({ error: "Complete the check to start another match.", check: "match", trace: trace.finish() }, 403);
  }
  try {
    await verifyTurnstile(c.env, token, ip, new URL(c.req.url).hostname, "match");
    trace.step("Turnstile", "Verified the match form");
    countGuard(c.env, "check_passed");
  } catch (err) {
    countGuard(c.env, "check_failed");
    if (err instanceof SignUpError) throw new HTTPException(err.status, { message: err.message });
    throw err;
  }
}
// #endregion

// #region snippet:worker-create
// Create a match: pick a fresh code and ask that code's Durable Object to set it up.
app.post("/matches", async (c) => {
  const trace = c.get("trace");
  const { turnstile, ...body } = await parseBody(c.req.raw, createMatchSchema);
  const check = await checkStart(c, turnstile);
  if (check) return check;
  trace.step("Worker", "Validated request with zod", `${body.mode} match, ${body.factions.length} factions`);
  const player = await playerForSession(c.env, getCookie(c, SESSION_COOKIE), trace);
  // The match keeps this copy of the map, so publishing a new version later can't change it mid-game.
  const map = await loadMap(c.env, DEFAULT_MAP, trace);

  let guest = getCookie(c, GUEST_COOKIE);
  if (!player && (!guest || !/^[\w-]{43}$/.test(guest))) {
    guest = randomToken();
    setCookie(c, GUEST_COOKIE, guest, { httpOnly: true, secure: true, sameSite: "Lax", path: "/api/matches", maxAge: 86400 });
  }
  const owner = await sha256(player ? `player:${player.id}` : `guest:${guest}`);
  const needsLobby = body.mode === "online" && body.factions.length > 1 + new Set(body.ai).size;
  const ticket = needsLobby ? await trace.timeAsync("D1", "Reserved space for a waiting lobby", () => reserveLobby(c.env.DB, owner, Date.now())) : null;
  if (needsLobby && !ticket) {
    countGuard(c.env, "lobbies_full");
    throw new HTTPException(429, { message: "Your waiting lobbies are full. Finish filling a lobby or play against AI instead." });
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newCode();
    // getByName always reaches the same object for the same name, from anywhere in the world.
    const stub = c.env.MATCH.getByName(code);
    const origin = new URL(c.req.url).origin;
    const res = await trace.timeAsync("Durable Object", `Called match ${code}`, async () => await stub.create(body, code, map, player, origin, { owner, guest: !player }, ticket), (r) =>
      r.ok ? "RPC: create()" : r.error,
    );
    if (res.ok) {
      trace.add(res.steps);
      countGuard(c.env, "match_created");
      trace.step("Analytics Engine", "Counted a match start", "no identity or match code in the counter");
      return c.json({ code, token: res.token, view: res.view, trace: trace.finish() } satisfies CreateMatchResponse);
    }
    if (res.status !== 409) {
      if (ticket) await c.env.DB.prepare(SQL.releaseLobby).bind(ticket).run();
      return fail(c, res);
    }
  }
  if (ticket) await c.env.DB.prepare(SQL.releaseLobby).bind(ticket).run();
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
  if (!sameOrigin(c.req.raw)) throw new HTTPException(403, { message: "Connect from the game site" });
  if (!socketToken(c.req.raw)) throw new HTTPException(401, { message: "A seat token is required" });
  const ip = c.req.header("CF-Connecting-IP") ?? "local";
  if (!(await c.env.API_LIMIT.limit({ key: `socket:${ip}` })).success) {
    countGuard(c.env, "socket_busy");
    return c.json({ error: "Wait a minute before reconnecting." }, 429);
  }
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
  const mail = Boolean(c.env.EMAIL_DOMAIN);
  const email = player && mail ? await emailStatus(c.env, player.id, trace) : null;
  return c.json({ player, turnstileSiteKey, mail, email, trace: trace.finish() } satisfies MeResponse);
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
    await trace.timeAsync("Turnstile", "Verified the Turnstile token", () => verifyTurnstile(c.env, body.turnstile, ip, new URL(c.req.url).hostname, "signup"), () =>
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

// --- Chapter 3: email, your data and replays ----------------------------------

async function signedInPlayer(c: Context<AppEnv>) {
  const player = await playerForSession(c.env, getCookie(c, SESSION_COOKIE), c.get("trace"));
  if (!player) throw new HTTPException(401, { message: "Sign in first" });
  return player;
}

// #region snippet:worker-email
// Add or change your address. Turnstile again, because each request sends an email to
// whatever address was typed, and a script must not be able to use the game to do that.
app.post("/me/email", async (c) => {
  const trace = c.get("trace");
  if (!c.env.EMAIL_DOMAIN) throw new HTTPException(503, { message: "This server doesn't send email" });
  if (!c.env.TURNSTILE_SECRET_KEY) throw new HTTPException(503, { message: "Adding an address needs Turnstile keys on this server" });
  const player = await signedInPlayer(c);
  const body = await parseBody(c.req.raw, setEmailSchema);
  try {
    const ip = c.req.header("CF-Connecting-IP") ?? null;
    await trace.timeAsync("Turnstile", "Verified the Turnstile token", () => verifyTurnstile(c.env, body.turnstile, ip, new URL(c.req.url).hostname, "email"), () =>
      "siteverify accepted it",
    );
    const email = await setEmail(c.env, player, body.email, new URL(c.req.url).origin, trace);
    log({ event: "email_added", player: player.id });
    return c.json({ email, trace: trace.finish() } satisfies EmailResponse);
  } catch (err) {
    if (err instanceof SignUpError || err instanceof AddressError) throw new HTTPException(err.status, { message: err.message });
    throw err;
  }
});
// #endregion

app.delete("/me/email", async (c) => {
  const trace = c.get("trace");
  const player = await signedInPlayer(c);
  await removeEmail(c.env, player.id, trace);
  return c.json({ email: null, trace: trace.finish() } satisfies EmailResponse);
});

// From the link in the confirmation email. The token is the proof, so no session is needed:
// the link may be opened on a phone that was never signed in.
app.post("/email/confirm", async (c) => {
  const trace = c.get("trace");
  const body = await parseBody(c.req.raw, confirmEmailSchema);
  try {
    const address = await confirmEmail(c.env, body.token, trace);
    return c.json({ address, trace: trace.finish() } satisfies ConfirmEmailResponse);
  } catch (err) {
    if (err instanceof AddressError) throw new HTTPException(err.status, { message: err.message });
    throw err;
  }
});

// The unsubscribe link in every email, and mail apps' one-click unsubscribe button (RFC 8058),
// which POSTs here with no cookies and a form body we don't need to read.
app.post("/email/unsubscribe", async (c) => {
  const trace = c.get("trace");
  const token = c.req.query("token") ?? "";
  if (token.length < 20 || token.length > 100) throw new HTTPException(400, { message: "That unsubscribe link is incomplete" });
  const removed = await unsubscribe(c.env, token, trace);
  log({ event: "email_unsubscribed", removed });
  return c.json({ trace: trace.finish() } satisfies DoneResponse);
});

// #region snippet:worker-delete-player
app.delete("/me", async (c) => {
  const trace = c.get("trace");
  const player = await signedInPlayer(c);
  await deletePlayer(c.env, player.id, trace);
  deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
  trace.step("Worker", "Cleared the session cookie");
  log({ event: "player_deleted", player: player.id });
  return c.json({ trace: trace.finish() } satisfies DoneResponse);
});
// #endregion

// #region snippet:worker-replay
// A finished match's replay, straight from R2. onlyIf passes the browser's If-None-Match
// header to R2, so a file the browser already has comes back as a 304 with no body.
app.get("/matches/:code/replay", async (c) => {
  const code = matchCode(c.req.param("code"));
  const object = await c.env.ARCHIVE.get(replayKey(code), { onlyIf: c.req.raw.headers });
  if (!object) throw new HTTPException(404, { message: `No replay for match ${code}. Replays are stored when a match ends.` });
  const headers = new Headers({ "Cache-Control": "public, max-age=3600", ETag: object.httpEtag });
  object.writeHttpMetadata(headers);
  if (!("body" in object)) return new Response(null, { status: 304, headers });
  return new Response(object.body, { headers });
});
// #endregion

app.route("/organiser", organiser);

app.get("/tournaments", async (c) => {
  const trace = c.get("trace");
  const { results } = await trace.timeAsync("D1", "Read recent tournaments", () =>
    c.env.DB.prepare(SQL.tournaments).all<TournamentList["tournaments"][number]>());
  c.header("Cache-Control", "no-store");
  return c.json({ tournaments: results, trace: trace.finish() } satisfies TournamentList);
});

// #region snippet:worker-tournaments
app.on(["GET", "POST"], "/tournaments/:id", async (c) => {
  const trace = c.get("trace");
  const id = c.req.param("id");
  if (!z.uuid().safeParse(id).success) throw new HTTPException(400, { message: "Invalid tournament link" });
  const entering = c.req.method === "POST";
  const player = entering ? await signedInPlayer(c) : await playerForSession(c.env, getCookie(c, SESSION_COOKIE), trace);
  if (entering && player) {
    await trace.timeAsync("D1", "Claimed a seed if available", () => c.env.DB.prepare(SQL.enterTournament).bind(id, player.id).run());
  }
  const data = await trace.timeAsync("D1", "Read the bracket", () => readBracket(c.env, id));
  if (!data) throw new HTTPException(404, { message: "Tournament not found" });
  const tournament = publicBracket(data, player?.id);
  if (entering && tournament.cancelled) throw new HTTPException(409, { message: "The organiser cancelled registration." });
  if (entering && !tournament.yourSeed) throw new HTTPException(409, { message: "The field is full" });
  if (entering && tournament.entrants.length === tournament.size && !tournament.games.length) {
    const { errors } = await trace.timeAsync("Workflows", "Started the bracket", () =>
      c.env.TOURNAMENTS.createBatch({ instances: [{ id }] }));
    // Concurrent or repeated entries can both see a full field. 10405 means it already started.
    if (errors.some((e) => e.code !== 10405)) throw new HTTPException(503, { message: "Couldn't start the bracket. Try again." });
  }
  c.header("Cache-Control", "private, no-store");
  return c.json({ tournament, trace: trace.finish() } satisfies TournamentResponse);
});
// #endregion

app.notFound((c) => c.json({ error: `No API route for ${c.req.method} ${c.req.path}` }, 404));

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status);
  log({ event: "unhandled_error", method: c.req.method, ray: c.req.header("cf-ray") });
  return c.json({ error: "Something went wrong on the server" }, 500);
});

function fail(c: Context<AppEnv>, res: Extract<RpcResult<object>, { ok: false }>) {
  return c.json({ error: res.error }, res.status);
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

// #region snippet:worker-handlers
// One Worker, three entry points: HTTP requests, batches from the mail queue, and incoming email.
export default {
  fetch: app.fetch,
  queue: deliverMail,
  email: receiveOrders,
} satisfies ExportedHandler<Env, MailMessage>;
// #endregion
