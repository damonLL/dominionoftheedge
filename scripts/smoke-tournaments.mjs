// Local: four new players play a complete tournament. Deployed: read-only checks.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as pause } from "node:timers/promises";

const base = new URL(process.argv[2] ?? "http://localhost:5199");
const local = ["localhost", "127.0.0.1"].includes(base.hostname);
const id = crypto.randomUUID();
const path = `/api/tournaments/${id}`;
const sessions = new Map();

async function api(path, seed = 0, body, expected = 200) {
  const response = await fetch(new URL(path, base), {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", cookie: sessions.get(seed) ?? "" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, expected, `${path}: ${response.status} ${data.error ?? ""}`);
  if (response.headers.has("set-cookie")) sessions.set(seed, response.headers.get("set-cookie").split(";")[0]);
  return data;
}

async function waitFor(test) {
  const until = Date.now() + 35000;
  do {
    const { tournament } = await api(path);
    assert.equal(tournament.yourSeed, null);
    if (test(tournament)) return tournament;
    await pause(500);
  } while (Date.now() < until);
  throw Error(`Timed out waiting for ${test}`);
}

async function play(game) {
  const join = `/api/matches/${game.code}/join`;
  await api(join, game.cobalt, { faction: "solar", commander: "" }, 400);
  const sockets = [];
  try {
    await Promise.all(["solar", "cobalt"].map(async (faction) => {
      const { token } = await api(join, game[faction], { faction, commander: "" });
      const url = new URL(`/api/matches/${game.code}/socket`, base);
      url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
      url.searchParams.set("token", token);
      const ws = new WebSocket(url);
      sockets.push(ws);
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("Match timed out")), 15000);
        ws.onerror = () => reject(Error("Socket error"));
        ws.onmessage = ({ data }) => {
          try {
            const msg = JSON.parse(data);
            if (msg.type === "error") throw Error(msg.message);
            if (msg.reason !== "welcome" && msg.type !== "resolved") return;
            assert.deepEqual(msg.view.you, [faction]);
            if (msg.type === "resolved") {
              assert(msg.trace.steps.some((s) => s.service === "Analytics Engine" && s.label.startsWith("Sent")));
              if (msg.view.status === "finished") {
                assert(msg.trace.steps.some((s) => s.service === "Workflows" && s.label.startsWith("Sent")));
                clearTimeout(timer);
                return resolve();
              }
            }
            ws.send(JSON.stringify({ type: "lock", submissions: { [faction]: [] } }));
          } catch (err) { clearTimeout(timer); reject(err); }
        };
      });
    }));
  } finally {
    for (const socket of sockets) socket.close();
  }
  const replay = await api(`/api/matches/${game.code}/replay`);
  assert.equal(replay.rounds.length, 2);
  console.log(`Stage ${game.stage}, match ${game.slot}: #${game.solar} vs #${game.cobalt}, draw`);
}

const list = await api("/api/tournaments");
assert(Array.isArray(list.tournaments));
const admin = await fetch(new URL("/api/organiser", base), { redirect: "manual" });
assert([302, 303, 403].includes(admin.status));
console.log("Public register available. Organiser page requires sign-in.");
if (local) {
  // Seed a local fixture without adding a development exception to the organiser route.
  const sql = `INSERT INTO tournaments (id,name,size,rounds,minutes,origin,created_at) VALUES ('${id}','Rim Cup',4,2,5,'${base.origin}',${Date.now()})`;
  execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--command", sql], { stdio: "pipe" });
  await api(path, 0, {}, 401);
  for (let seed = 1; seed <= 4; seed++) {
    const callsign = `Rim ${id.slice(0, 6)} ${seed}`;
    await api("/api/players", seed, { callsign, turnstile: "XXXX.DUMMY.TOKEN.XXXX" });
    const { tournament } = await api(path, seed, {});
    assert.equal(tournament.yourSeed, seed);
    if (seed === 1) assert.equal((await api(path, seed, {})).tournament.entrants.length, 1);
  }
  console.log("Four seeds registered. Guest refused. Repeat entry kept one seat.");
  const semis = await waitFor((t) => t.games.length === 2);
  await play(semis.games[1]);
  await play(semis.games[0]);
  const final = await waitFor((t) => t.games.length === 3);
  assert.deepEqual(final.games.slice(0, 2).map((g) => g.winner), [1, 2]);
  await play(final.games[2]);
  const result = await waitFor((t) => t.champion !== null);
  assert.equal(result.champion, 1);
  assert(result.games.every((g) => g.draw));
  console.log("Champion: seed #1. Three replays and six round traces checked.");
}
