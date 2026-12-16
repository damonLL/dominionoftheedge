// Send messages to a match over its WebSocket and print what comes back.
// Used by the exercises in docs/01-online-matches.md, docs/02-players-and-data.md and docs/03-play-by-mail.md.
//
//   node scripts/ws.mjs <base-url> <code> <token> ['<json message>' ...]
//
// Uses the WebSocket client built into Node.js 22, so there's nothing to install.
// Prints one line per message received: its type, and for views, which seats
// have sealed orders and what this seat's sealed orders are.

const [base, code, token, ...messages] = process.argv.slice(2);
if (!base || !code || !token) {
  console.error("usage: node scripts/ws.mjs <base-url> <code> <token> ['<json message>' ...]");
  process.exit(2);
}

const url = `${base.replace(/^http/, "ws")}/api/matches/${code}/socket?token=${encodeURIComponent(token)}`;
const ws = new WebSocket(url);
let sent = 0;

const summary = (msg) => {
  if (msg.type === "error") return { type: "error", message: msg.message };
  const v = msg.view;
  return {
    type: msg.type,
    reason: msg.reason,
    round: v.state.round,
    sealed: v.seats.filter((s) => s.locked).map((s) => s.faction),
    yourOrders: v.yourOrders,
    // Status and winners are added only for a finished match, to keep the output short during play.
    ...(v.state.status === "finished" ? { status: "finished", winners: v.state.winners } : {}),
  };
};

ws.addEventListener("message", (event) => {
  console.log(JSON.stringify(summary(JSON.parse(String(event.data)))));
  // The first message is always the welcome view. After that, send the next message on each reply.
  if (sent < messages.length) ws.send(messages[sent++]);
  else ws.close();
});
ws.addEventListener("error", () => {
  console.error("The connection failed. Check the code and token.");
  process.exit(1);
});
ws.addEventListener("close", () => process.exit(0));
setTimeout(() => {
  console.error("No reply after 10 seconds.");
  process.exit(1);
}, 10_000);
