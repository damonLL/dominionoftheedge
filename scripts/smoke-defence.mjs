// A single ordinary game on localhost. Deployed checks are read-only.
import assert from "node:assert/strict";
const base = new URL(process.argv[2] ?? "http://localhost:5199");
const local = ["localhost", "127.0.0.1"].includes(base.hostname);
const get = (path) => fetch(new URL(path, base), { redirect: "manual" });
const map = await get("/api/map");
assert.equal(map.status, 200);
assert.equal(map.headers.get("X-Content-Type-Options"), "nosniff");
assert.equal(map.headers.get("X-Frame-Options"), "DENY");
console.log("Public map: available, framing disabled.");
const costs = await get("/api/organiser?view=costs");
assert([302, 303, 403].includes(costs.status));
console.log("Daily costs: organiser sign-in required.");
if (!local) {
  const home = await get("/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("Content-Security-Policy") ?? "", /frame-ancestors 'none'/);
  assert.match(home.headers.get("Content-Security-Policy-Report-Only") ?? "", /challenges.cloudflare.com/);
  console.log("Browser policy: framing blocked, resource checks in report-only mode.");
} else {
  const res = await fetch(new URL("/api/matches", base), {
    method: "POST", headers: { "Content-Type": "application/json", Origin: base.origin },
    body: JSON.stringify({ mode: "online", creatorFaction: "solar", factions: ["solar", "cobalt"] }),
  });
  assert.equal(res.status, 200);
  const { code, token, trace, view } = await res.json();
  assert(res.headers.getSetCookie().some((s) => s.startsWith("doe_guest=") && /HttpOnly/i.test(s)));
  assert.equal(view.status, "lobby");
  assert(Math.abs(view.expiresAt - Date.now() - 7 * 86400000) < 30000);
  for (const name of ["Rate limit", "D1", "Alarm", "Analytics Engine"]) assert(trace.steps.some((s) => s.service === name));
  console.log("Guest lobby: reserved, seven-day alarm set, start counted.");
  const url = new URL(`/api/matches/${code}/socket`, base);
  url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url, ["doe.v1", `seat.${token}`]);
  try {
    const welcome = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("No welcome")), 8000);
      socket.onmessage = ({ data }) => { clearTimeout(timer); resolve(JSON.parse(data)); };
      socket.onerror = () => { clearTimeout(timer); reject(Error("Connection failed")); };
    });
    assert.deepEqual(welcome.view.you, ["solar"]);
    assert.equal(socket.protocol, "doe.v1");
    assert.equal(new URL(socket.url).search, "");
    console.log("Solar connected: doe.v1, no seat token in the URL.");
  } finally { socket.close(); }
}
