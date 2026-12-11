// End-to-end check of the match Durable Object over real WebSockets.
// Plays one online round between two seats and tries the obvious ways to cheat.
//
//   node scripts/smoke-match.mjs                       # against npm run dev (port 5173)
//   node scripts/smoke-match.mjs http://localhost:5199
//   node scripts/smoke-match.mjs https://dominionoftheedge.dev
//
// Needs Node 22 or later for the built-in WebSocket.

const BASE = (process.argv[2] ?? "http://localhost:5173").replace(/\/$/, "");
const WS_BASE = BASE.replace(/^http/, "ws");
let failures = 0;

const check = (ok, label, extra = "") => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${label}${extra ? `  (${extra})` : ""}`);
  if (!ok) failures++;
};

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

/** Opens a socket and collects messages; next(type) waits for the next message of that type. */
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
  const next = (match, ms = 5000) => {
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
  const send = (m) => ws.send(JSON.stringify(m));
  return { ws, opened, next, send };
}

const isType = (type, reason) => (m) => m.type === type && (!reason || m.reason === reason);

console.log(`Smoke test against ${BASE}\n`);

// The Worker turns bad requests away before they reach a Durable Object.
check((await api("GET", "/api/matches/nope")).status === 400, "bad match code is rejected by the Worker");
check((await api("GET", "/api/matches/ZZZZZZ")).status === 404, "unknown match returns 404");
check((await api("GET", "/api/matches/ZZZZZZ/socket?token=x")).status === 426, "socket route needs a WebSocket upgrade");
check((await api("POST", "/api/resolve", { state: {}, submissions: {} })).status === 404, "the Chapter 0 /api/resolve route is gone");

// Create an online match as Solar and join as Ultraviolet.
const created = await api("POST", "/api/matches", {
  mode: "online",
  factions: ["solar", "ultraviolet"],
  creatorFaction: "solar",
  commanders: { solar: "Vale" },
});
check(created.status === 200 && created.json.view.status === "lobby", "create an online match", created.json?.code);
const { code, token: solarToken } = created.json;

const lobby = await api("GET", `/api/matches/${code}`);
check(lobby.json?.lobby.seats.find((s) => s.faction === "ultraviolet")?.claimed === false, "lobby shows the open seat");
check(!JSON.stringify(lobby.json).includes(solarToken), "lobby doesn't leak the seat token");

const joined = await api("POST", `/api/matches/${code}/join`, { faction: "ultraviolet", commander: "Broker" });
check(joined.status === 200 && typeof joined.json.token === "string", "join the open seat");
const again = await api("POST", `/api/matches/${code}/join`, { faction: "ultraviolet", commander: "Thief" });
check(again.status === 400, "a taken seat can't be joined twice", again.json?.error);

// A forged token never gets a socket.
const forged = connect(code, "forged-token");
check(await forged.opened.then(() => false, () => true), "a forged seat token is refused");

const solar = connect(code, solarToken);
const uv = connect(code, joined.json.token);
await Promise.all([solar.opened, uv.opened]);
const welcome = await solar.next(isType("view", "welcome"));
check(welcome.view.status === "playing" && welcome.view.you.join() === "solar", "Solar's socket is welcomed as Solar");
await uv.next(isType("view", "welcome"));

// Solar seals a move. Ultraviolet learns that Solar is locked, but not what Solar ordered.
const solarFleet = welcome.view.state.fleets.find((f) => f.faction === "solar" && f.at === "corona");
solar.send({ type: "lock", submissions: { solar: [{ type: "move", fleet: solarFleet.id, to: "kestrel" }] } });
const uvSees = await uv.next(isType("view", "locked"));
const solarSeat = uvSees.view.seats.find((s) => s.faction === "solar");
check(solarSeat.locked && Object.keys(uvSees.view.yourOrders).length === 0, "Ultraviolet sees Solar is locked, not the orders");
check(!JSON.stringify(uvSees).includes('"to":"kestrel"'), "Solar's sealed move never reaches Ultraviolet");

// Ultraviolet tries to give orders for Solar's fleets.
uv.send({ type: "lock", submissions: { solar: [{ type: "hold", fleet: solarFleet.id }] } });
const refused = await uv.next(isType("error"));
check(/don't command/.test(refused.message), "orders for someone else's faction are refused", refused.message);

// Ultraviolet seals, and the round resolves for both.
uv.send({ type: "lock", submissions: { ultraviolet: [] } });
const [r1, r2] = await Promise.all([solar.next(isType("resolved")), uv.next(isType("resolved"))]);
const moved = r1.view.state.fleets.find((f) => f.id === solarFleet.id);
check(r1.view.state.round === 2 && r2.view.state.round === 2, "both seats get the resolved round");
check(moved?.at === "kestrel", "the Durable Object ran the engine", `fleet now at ${moved?.at}`);
check(r1.trace.steps.some((s) => s.service === "Storage"), "the trace includes the storage write");

// Reconnecting with the same token picks up where we left off.
solar.ws.close();
const back = connect(code, solarToken);
await back.opened;
const rewelcome = await back.next(isType("view", "welcome"));
check(rewelcome.view.state.round === 2, "reconnecting restores the match from the Durable Object");

back.ws.close();
uv.ws.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
