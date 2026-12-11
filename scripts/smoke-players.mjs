// End-to-end check of Chapter 2: players, Turnstile, history and the leaderboard.
//
//   node scripts/smoke-players.mjs http://localhost:5173        # full run, needs .dev.vars and the local migrations
//   node scripts/smoke-players.mjs https://dominionoftheedge.dev
//
// Locally, Cloudflare's Turnstile test keys accept a dummy token, so the
// script signs up two players, plays a two-round online match to the end and
// checks that the result reached D1 and the leaderboard reached KV.
// Against a deployed copy, a real Turnstile secret refuses the dummy token,
// so the script checks that refusal and the read-only routes instead.

const BASE = (process.argv[2] ?? "http://localhost:5173").replace(/\/$/, "");
const WS_BASE = BASE.replace(/^http/, "ws");
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)/.test(BASE);
const DUMMY = "XXXX.DUMMY.TOKEN.XXXX";
let failures = 0;

const check = (ok, label, extra = "") => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${label}${extra ? `  (${extra})` : ""}`);
  if (!ok) failures++;
};

/** A tiny cookie jar per player: just the session cookie. */
function client() {
  let cookie = "";
  return {
    get cookie() {
      return cookie;
    },
    async api(method, path, body) {
      const res = await fetch(BASE + path, {
        method,
        headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const set = res.headers.getSetCookie?.() ?? [];
      for (const c of set) if (c.startsWith("doe_session=")) cookie = c.split(";")[0].endsWith("=") ? "" : c.split(";")[0];
      return { status: res.status, json: await res.json().catch(() => null), setCookie: set };
    },
  };
}

function connect(code, token) {
  const ws = new WebSocket(`${WS_BASE}/api/matches/${code}/socket?token=${encodeURIComponent(token)}`);
  const inbox = [];
  const waiters = [];
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(e.data);
    const i = waiters.findIndex((w) => w.match(msg));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  });
  const next = (match, ms = 8000) => {
    const i = inbox.findIndex(match);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { match, resolve };
      waiters.push(w);
      setTimeout(() => {
        const j = waiters.indexOf(w);
        if (j >= 0) waiters.splice(j, 1);
        reject(new Error("timed out waiting for a message"));
      }, ms);
    });
  };
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("socket error")), { once: true });
  });
  return { ws, opened, next, send: (m) => ws.send(JSON.stringify(m)) };
}

const steps = (trace) => (trace?.steps ?? []).map((s) => `${s.service}: ${s.label}`);

async function main() {
  console.log(`Chapter 2 checks against ${BASE}${LOCAL ? " (local, full run)" : " (deployed, read-only)"}\n`);
  const guest = client();

  const me = await guest.api("GET", "/api/me");
  check(me.status === 200 && me.json.player === null, "a browser with no cookie is a guest");
  check(typeof me.json.turnstileSiteKey === "string" && me.json.turnstileSiteKey.length > 10, "the Turnstile site key is served", me.json.turnstileSiteKey);

  const map = await guest.api("GET", "/api/map");
  check(map.status === 200 && steps(map.json.trace).some((s) => s.startsWith("KV:")), "the map is read through KV", steps(map.json.trace).find((s) => s.startsWith("KV:")));

  const bad = await guest.api("POST", "/api/players", { callsign: "<script>", turnstile: DUMMY });
  check(bad.status === 400, "a bad callsign is refused", bad.json?.error);

  const board = await guest.api("GET", "/api/leaderboard");
  check(board.status === 200 && Array.isArray(board.json.leaderboard.rows), "the leaderboard loads", `source ${board.json?.source}`);

  const history = await guest.api("GET", "/api/me/matches");
  check(history.status === 401, "match history needs a session");

  if (!LOCAL) {
    const dummy = await guest.api("POST", "/api/players", { callsign: `Smoke${Date.now() % 100000}`, turnstile: DUMMY });
    check(dummy.status === 403 && /Turnstile/.test(dummy.json?.error ?? ""), "the real Turnstile secret refuses a test token", dummy.json?.error);
    return;
  }

  // --- Local: two players play a short match to the end. ---
  const suffix = Math.random().toString(36).slice(2, 7);
  const [nova, kite] = [client(), client()];
  const a = await nova.api("POST", "/api/players", { callsign: `Nova ${suffix}`, turnstile: DUMMY });
  check(a.status === 200 && nova.cookie.length > 20, "sign up sets a session cookie", a.json?.player?.callsign);
  const flags = a.setCookie.find((c) => c.startsWith("doe_session="));
  check(/HttpOnly/i.test(flags) && /Secure/i.test(flags) && /SameSite=Lax/i.test(flags), "the cookie is HttpOnly, Secure and SameSite=Lax");
  const dup = await kite.api("POST", "/api/players", { callsign: `NOVA ${suffix.toUpperCase()}`, turnstile: DUMMY });
  check(dup.status === 409, "callsigns are unique regardless of case", dup.json?.error);
  const b = await kite.api("POST", "/api/players", { callsign: `Kite ${suffix}`, turnstile: DUMMY });
  check(b.status === 200, "a second player signs up", b.json?.player?.callsign);
  check((await nova.api("GET", "/api/me")).json.player?.callsign === `Nova ${suffix}`, "the cookie signs Nova in");

  const created = await nova.api("POST", "/api/matches", {
    mode: "online",
    factions: ["solar", "ultraviolet"],
    maxRounds: 2,
    commanders: {},
    creatorFaction: "solar",
  });
  const code = created.json.code;
  check(created.json.view.seats[0].commander === `Nova ${suffix}` && created.json.view.seats[0].signedIn, "the creator's seat is named after their callsign", code);
  const twice = await nova.api("POST", `/api/matches/${code}/join`, { faction: "ultraviolet", commander: "" });
  check(twice.status === 400, "one player can't take both seats", twice.json?.error);
  const joined = await kite.api("POST", `/api/matches/${code}/join`, { faction: "ultraviolet", commander: "" });
  check(joined.status === 200, "Kite takes the other seat");

  const s = connect(code, created.json.token);
  const u = connect(code, joined.json.token);
  await Promise.all([s.opened, u.opened]);
  const welcome = await s.next((m) => m.type === "view" && m.reason === "welcome");
  check(welcome.map?.id === "the-rim" && welcome.map.systems.length > 0, "the welcome message carries the match's own map");
  await u.next((m) => m.type === "view" && m.reason === "welcome");

  let last;
  for (let round = 1; round <= 2; round++) {
    s.send({ type: "lock", submissions: { solar: [] } });
    await s.next((m) => m.type === "view" && m.reason === "locked");
    u.send({ type: "lock", submissions: { ultraviolet: [] } });
    last = await u.next((m) => m.type === "resolved");
    await s.next((m) => m.type === "resolved");
  }
  check(last.view.state.status === "finished", "the match ends at the round limit", `winners ${last.view.state.winners}`);
  const trail = steps(last.trace);
  check(trail.includes("D1: Recorded the result"), "the Durable Object recorded the result in D1");
  check(trail.includes("KV: Published the leaderboard"), "and published the leaderboard to KV");

  const after = await guest.api("GET", "/api/leaderboard");
  const rows = after.json.leaderboard.rows.filter((r) => r.callsign.endsWith(suffix));
  check(after.json.source === "kv" && rows.length === 2 && rows.every((r) => r.games === 1 && r.draws === 1), "both commanders are on the leaderboard with a draw", `source ${after.json.source}`);

  const mine = await nova.api("GET", "/api/me/matches");
  const entry = mine.json.matches.find((m) => m.code === code);
  check(entry?.result === "draw" && entry.others[0]?.callsign === `Kite ${suffix}`, "Nova's history shows the match and her opponent");

  const out = await nova.api("DELETE", "/api/session");
  check(out.status === 200 && nova.cookie === "", "signing out clears the cookie");
  check((await nova.api("GET", "/api/me")).json.player === null, "and the old session no longer works");

  s.ws.close();
  u.ws.close();
}

main()
  .catch((err) => {
    console.error(err);
    failures++;
  })
  .finally(() => {
    console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
    process.exit(failures ? 1 : 0);
  });
