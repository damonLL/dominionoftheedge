// End-to-end check of the AI commanders (Chapter 4), over real WebSockets.
// Creates a local match against AI commanders, plays a few rounds with random
// moves, checks the comms channel, and prints what each AI turn cost.
//
//   node scripts/smoke-ai.mjs                          # against npm run dev (port 5173)
//   node scripts/smoke-ai.mjs http://localhost:5199 3  # 3 rounds (the default), 1 AI seat
//   node scripts/smoke-ai.mjs http://localhost:5199 2 3   # 2 rounds against 3 AI commanders
//
// Each AI seat calls Workers AI once a round, even locally, so this uses part of
// your account's daily Workers AI allowance: about 50 to 100 neurons per AI turn
// with the default model. Turns over AI_DAILY_TURNS use the rules commander.
// Needs Node 22 or later for the built-in WebSocket.

const BASE = (process.argv[2] ?? "http://localhost:5173").replace(/\/$/, "");
const ROUNDS = Number(process.argv[3] ?? 3);
const AI_SEATS = Math.min(3, Math.max(1, Number(process.argv[4] ?? 1)));
const WS_BASE = BASE.replace(/^http/, "ws");
const ALL = ["solar", "cobalt", "viridian", "ultraviolet"];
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

/** Opens a socket and collects messages; next(match) waits for the next message that matches. */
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
  const next = (match, ms = 10_000) => {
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

const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** Random moves for our fleets, along real hyperlanes. The engine checks them anyway. */
function randomOrders(map, state, faction) {
  const lanes = (id) => map.lanes.flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : []));
  return state.fleets.filter((f) => f.faction === faction).map((f) => (Math.random() < 0.3 ? { type: "hold", fleet: f.id } : { type: "move", fleet: f.id, to: pick(lanes(f.at)) }));
}

const factions = ALL.slice(0, AI_SEATS + 1);
const ai = factions.slice(1);
console.log(`Local match: solar (you) against ${ai.join(", ")}, ${ROUNDS} rounds, at ${BASE}\n`);

const created = await api("POST", "/api/matches", { mode: "local", factions, commanders: {}, ai });
check(created.status === 200, "created a match with AI seats", created.json?.error);
if (created.status !== 200) process.exit(1);
const { code, token } = created.json;
check(created.json.view.you.join() === "solar", "the seat token commands only the human seat", created.json.view.you.join());
check(created.json.trace.steps.some((s) => s.service === "Agents SDK"), "the match briefed its AI commanders");

const refused = await api("POST", "/api/matches", { mode: "local", factions: ["solar", "cobalt"], commanders: {}, ai: ["solar", "cobalt"] });
check(refused.status === 400, "refused a match with no seat for a person", refused.json?.error);

const me = connect(code, token);
await me.opened;
const welcome = await me.next((m) => m.type === "view" && m.reason === "welcome");
const map = welcome.map;
check(welcome.view.seats.filter((s) => s.ai).length === ai.length, "the view marks the AI seats");

me.send({ type: "say", faction: "ultraviolet", text: "pretending to be someone else" });
const notMine = await me.next((m) => m.type === "error");
check(/speak for|AI commander/.test(notMine.message), "can't post as another seat", notMine.message);
me.send({ type: "say", faction: "solar", text: "Greetings, commanders. Shall we share the Edge?" });
const said = await me.next((m) => m.type === "view" && m.reason === "message");
check(said.view.comms.at(-1)?.text === "Greetings, commanders. Shall we share the Edge?", "posted on the comms channel");

let view = said.view;
for (let round = 1; round <= ROUNDS && view.state.status === "active"; round++) {
  const started = Date.now();
  me.send({ type: "lock", submissions: { solar: randomOrders(map, view.state, "solar") } });
  // Wait until the round resolves: every AI commander has answered by then.
  const resolved = await me.next((m) => m.type === "resolved", 120_000);
  const steps = resolved.trace.steps;
  view = resolved.view;
  const report = view.last.report;
  const aiOrders = report.orders.filter((o) => ai.includes(o.faction));
  check(aiOrders.length > 0, `round ${round} resolved with AI orders`, `${((Date.now() - started) / 1000).toFixed(1)} s, cause ${resolved.cause}`);
  check(aiOrders.every((o) => o.outcome !== "invalid"), `round ${round}: every AI order was legal`);
  const workersAi = steps.find((s) => s.service === "Workers AI");
  if (workersAi) console.log(`        last AI turn: ${workersAi.label}, ${workersAi.detail}`);
  for (const c of view.comms.filter((c) => c.ai && c.round === round)) console.log(`        ${c.faction}: ${c.text}`);
}

me.ws.close();
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
