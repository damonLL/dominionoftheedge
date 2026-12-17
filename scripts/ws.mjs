// Send messages to a match over its WebSocket and print what comes back.
// Used by the exercises in docs/01-online-matches.md, docs/02-players-and-data.md,
// docs/03-play-by-mail.md and docs/04-ai-commanders.md.
//
//   node scripts/ws.mjs <base-url> <code> <token> ['<json message>' ...] [--wait <seconds>]
//
// Uses the WebSocket client built into Node.js 22, so there's nothing to install.
// Prints one line per message received: its type, and for views, which seats
// have sealed orders and what this seat's sealed orders are. When a round resolves,
// it lists the worlds that changed hands. Each new message on the match's comms
// channel (Chapter 4) gets a line of its own.
//
// Without --wait, the script closes once every message has had a reply. With it,
// it keeps listening for that many seconds after the last one, to catch what the
// match pushes later, such as an AI commander's orders.

const args = process.argv.slice(2);
const flag = args.indexOf("--wait");
const wait = flag >= 0 ? Number(args.splice(flag, 2)[1]) : 0;
const [base, code, token, ...messages] = args;
if (!base || !code || !token || !(wait >= 0)) {
  console.error("usage: node scripts/ws.mjs <base-url> <code> <token> ['<json message>' ...] [--wait <seconds>]");
  process.exit(2);
}

const url = `${base.replace(/^http/, "ws")}/api/matches/${code}/socket?token=${encodeURIComponent(token)}`;
const ws = new WebSocket(url);
let sent = 0;
let heard = false;
const seen = new Set();

const summary = (msg) => {
  if (msg.type === "error") return { type: "error", message: msg.message };
  const v = msg.view;
  const took = msg.type === "resolved" ? (v.last?.report?.events ?? []).filter((e) => e.type === "capture").map((e) => `${e.faction} ${e.system}`) : [];
  return {
    type: msg.type,
    reason: msg.reason,
    round: v.state.round,
    sealed: v.seats.filter((s) => s.locked).map((s) => s.faction),
    yourOrders: v.yourOrders,
    ...(took.length ? { took } : {}),
    // Status and winners are added only for a finished match, to keep the output short during play.
    ...(v.state.status === "finished" ? { status: "finished", winners: v.state.winners } : {}),
  };
};

/** Comms messages this script hasn't printed yet. */
const newComms = (msg) =>
  (msg.view?.comms ?? []).filter((c) => {
    const key = `${c.faction}:${c.at}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

ws.addEventListener("message", (event) => {
  const msg = JSON.parse(String(event.data));
  console.log(JSON.stringify(summary(msg)));
  for (const c of newComms(msg)) console.log(JSON.stringify({ type: "comms", round: c.round, from: c.faction, ...(c.ai ? { ai: true } : {}), text: c.text }));
  // The first message is always the welcome view. After that, send the next message on each reply.
  if (sent < messages.length) ws.send(messages[sent++]);
  else if (!wait) ws.close();
  else if (!heard) {
    heard = true;
    setTimeout(() => ws.close(), wait * 1000);
  }
});
ws.addEventListener("error", () => {
  console.error("The connection failed. Check the code and token.");
  process.exit(1);
});
ws.addEventListener("close", () => process.exit(0));
setTimeout(() => {
  console.error("No reply after 10 seconds.");
  process.exit(1);
}, 10_000 + wait * 1000);
