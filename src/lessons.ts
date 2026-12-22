// What each request teaches. The compact Signal log shows `short`; the
// expanded "Under the hood" view shows everything else, including the code
// excerpts named in `snippets` (marked with #region in the source files).

/**
 * A stop on the way. `skipped` explains a service the request did not touch.
 * With `ifUsed`, the hop counts as used whenever the trace shows that service did
 * some work, and as skipped (for the `skipped` reason) when it didn't.
 */
export type Hop = string | { name: string; skipped: string; ifUsed?: boolean };

export interface Lesson {
  title: string;
  /** One sentence for the compact panel. */
  short: string;
  /** The services the request passed through, in order. */
  hops: Hop[];
  body: string;
  more?: string[];
  snippets: string[];
  docs: { label: string; href: string }[];
}

const SKIPPED_WORKER_WS = { name: "Worker", skipped: "The socket already leads to the Durable Object" };

const AI_DOCS = [
  { label: "Agents SDK", href: "https://developers.cloudflare.com/agents/" },
  { label: "Scheduling tasks", href: "https://developers.cloudflare.com/agents/agent-class/schedule-tasks/" },
  { label: "Workers AI JSON mode", href: "https://developers.cloudflare.com/workers-ai/features/json-mode/" },
  { label: "AI Gateway with Workers AI", href: "https://developers.cloudflare.com/ai-gateway/integrations/aig-workers-ai-binding/" },
];

const PLAY_BY_MAIL_DOCS = [
  { label: "Durable Object alarms", href: "https://developers.cloudflare.com/durable-objects/api/alarms/" },
  { label: "Queues", href: "https://developers.cloudflare.com/queues/" },
  { label: "Email Service", href: "https://developers.cloudflare.com/email-service/" },
];

export const LESSONS: Record<string, Lesson> = {
  page: {
    title: "Workers Static Assets",
    short: "The page and its files came from Static Assets. The Worker didn't run.",
    hops: ["Browser", "Static Assets", { name: "Worker", skipped: "Asset requests never start the Worker" }],
    body:
      "The page, its JavaScript and its CSS come straight from Workers Static Assets. Asset requests never start your Worker, so they cost nothing and are cached close to the player. wrangler.jsonc sends only /api/* to the Worker.",
    more: [
      "Every deploy uploads the build output with the Worker. A link such as /match/ABC123 has no file of its own, so single-page-application mode returns index.html and React reads the path.",
    ],
    snippets: ["wrangler-assets"],
    docs: [
      { label: "Static Assets", href: "https://developers.cloudflare.com/workers/static-assets/" },
      { label: "Routing to the Worker", href: "https://developers.cloudflare.com/workers/static-assets/routing/worker-script/" },
      { label: "Billing", href: "https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/" },
    ],
  },
  "GET /api/map": {
    title: "A map from Workers KV",
    short: "The Worker read the map from Workers KV, with the copy bundled in the Worker as a fallback.",
    hops: ["Browser", "Worker", "KV"],
    body:
      "Maps live in Workers KV under keys like map:the-rim. npm run maps:publish validates the file and writes it to KV, and the game picks it up within about a minute, with no deploy. The Worker checks what it read with the same parseMap() the tests use, and falls back to the map bundled into the Worker if the key is missing or the file is broken.",
    more: [
      "cacheTtl: 60 keeps a copy of the value in this Cloudflare data centre for a minute, so most reads never leave it. That's also why a newly published map can take up to a minute to appear: KV is eventually consistent, which suits data that's read far more often than it changes.",
      "The response sets Cache-Control: public, max-age=60, so your browser reuses the map for a minute too.",
    ],
    snippets: ["worker-map", "kv-map"],
    docs: [
      { label: "How KV works", href: "https://developers.cloudflare.com/kv/concepts/how-kv-works/" },
      { label: "Reading key-value pairs", href: "https://developers.cloudflare.com/kv/api/read-key-value-pairs/" },
      { label: "Hono on Workers", href: "https://hono.dev/docs/getting-started/cloudflare-workers" },
    ],
  },
  "POST /api/matches": {
    title: "One Durable Object per match",
    short: "The Worker set up a Durable Object for the new match code.",
    hops: [
      "Browser",
      "Worker",
      "Rate limit",
      { name: "Turnstile", skipped: "Ordinary match starts need no extra check", ifUsed: true },
      { name: "D1", skipped: "No session or waiting lobby", ifUsed: true },
      "KV",
      "Durable Object",
      "Storage",
      { name: "Alarm", skipped: "No scheduled work", ifUsed: true },
      { name: "Agents SDK", skipped: "Only matches with AI commanders brief any", ifUsed: true },
      { name: "Analytics Engine", skipped: "Only successful starts", ifUsed: true },
    ],
    body:
      "The Worker picked a six-character code and called env.MATCH.getByName(code). Every call with that name, from anywhere in the world, reaches the same single instance, so the match has exactly one copy and it lives there. The object saved the match in its own storage and returned your seat token.",
    more: [
      "The Worker calls create() on the object over RPC. If that code is already in use, the object answers with a 409 and the Worker tries another code.",
      "The object stores only a SHA-256 hash of the token. The token itself exists in one place, this browser's localStorage, so a reload reconnects you to the same seat. It's hidden below for the same reason you'd hide a password.",
      "Chapter 2: if you're signed in, the Worker looks up your session in D1 first, so your seat is tied to your player and the result can be recorded. It also reads the map from KV and hands the match its own copy, so publishing a new map later can't change a game in progress.",
      "Chapter 4: a match with AI seats that's ready to play briefs one Agent per AI commander before it answers. Each brief only schedules the commander's planning, so it takes milliseconds.",
      "Chapter 6: a burst of starts can trigger a Turnstile check. D1 counts waiting lobbies. An alarm closes a lobby after a week or an unfinished game after 30 days without activity if it has no deadline.",
    ],
    snippets: ["worker-check", "worker-create", "defence-expiry", "do-create", "wrangler-do", "do-brief"],
    docs: [
      { label: "What are Durable Objects?", href: "https://developers.cloudflare.com/durable-objects/concepts/what-are-durable-objects/" },
      { label: "Namespace and getByName", href: "https://developers.cloudflare.com/durable-objects/api/namespace/" },
      { label: "Storage API", href: "https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/" },
    ],
  },
  "GET /api/matches/:code": {
    title: "Calling a Durable Object over RPC",
    short: "The Worker called lobby() on the match's Durable Object.",
    hops: ["Browser", "Worker", "Durable Object"],
    body:
      "The Worker called lobby() on the match's Durable Object as if it were a local async function. RPC carries the arguments and the return value for you, so the object needs no URL routing or JSON parsing of its own. The lobby lists who has taken a seat and never includes anyone's token.",
    more: [
      "This read didn't touch storage. The object loaded the match once when it started, inside blockConcurrencyWhile(), and answers from memory after that.",
    ],
    snippets: ["worker-lobby", "do-load"],
    docs: [
      { label: "Workers RPC", href: "https://developers.cloudflare.com/workers/runtime-apis/rpc/" },
      { label: "Calling a Durable Object", href: "https://developers.cloudflare.com/durable-objects/best-practices/create-durable-object-stubs-and-send-requests/" },
    ],
  },
  "POST /api/matches/:code/join": {
    title: "Claiming a seat without a race",
    short: "The match's Durable Object gave you a seat and a token.",
    hops: ["Browser", "Worker", "Rate limit", { name: "D1", skipped: "Only asked when you have a session cookie", ifUsed: true }, "Durable Object", "Storage"],
    body:
      "If two players pick the same seat at the same moment, both requests reach the same object. It checks the seat and saves it with no await in between, and Durable Objects don't deliver new events while a storage write is in flight. One player gets the seat and the other gets a 409.",
    more: [
      "The token is 32 random bytes. The object keeps only its hash, so even someone who could read the match's storage couldn't take your seat.",
      "Chapter 2: a signed-in player can hold only one seat per match. Otherwise one person could take both sides and farm wins for the leaderboard.",
    ],
    snippets: ["worker-join", "do-join", "do-token"],
    docs: [
      { label: "Rules of Durable Objects", href: "https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/" },
      { label: "Input and output gates", href: "https://blog.cloudflare.com/durable-objects-easy-fast-correct-choose-three/" },
    ],
  },
  "WS connect": {
    title: "A WebSocket that can sleep",
    short: "The Worker handed your WebSocket to the match's Durable Object.",
    hops: ["Browser", "Worker", "Rate limit", "Durable Object"],
    body:
      "The Worker checked the request and passed the upgrade to the match's Durable Object, which accepted it with ctx.acceptWebSocket(). That is the Hibernation API: while nobody is sending orders, the object can leave memory and the connection stays open. Hibernated objects aren't billed for duration. The first message is your view of the match.",
    more: [
      "The browser offers a protocol and a seat token during the handshake. The Worker checks the browser origin and connection rate. The object checks the seat and accepts only the protocol name. The URL contains no seat token.",
      "Each socket keeps its message counter in its attachment. The counter survives hibernation, so the match can sleep between orders.",
      "From here on, messages on this socket go straight to the Durable Object. The Worker isn't involved again until you reconnect.",
    ],
    snippets: ["worker-socket", "defence-socket", "do-accept", "client-connect"],
    docs: [
      { label: "WebSockets in Durable Objects", href: "https://developers.cloudflare.com/durable-objects/best-practices/websockets/" },
      { label: "WebSocket Hibernation API", href: "https://developers.cloudflare.com/durable-objects/api/state/#acceptwebsocket" },
    ],
  },
  "WS lock": {
    title: "Sealed orders",
    short: "Your orders went straight to the Durable Object over the open socket.",
    hops: ["Browser", SKIPPED_WORKER_WS, "Durable Object", "Storage"],
    body:
      "Your browser sent only your own orders, never the game. The Durable Object checked them against its copy of the game and saved them. The other players were told that you're done, but not what you ordered. In Chapter 0 the browser sent the whole game state, so a player could change it. Now they can't.",
    more: [
      "lockOrders() drops any order for a fleet you don't own. When the last commander seals, it runs the same engine Chapter 0 used, inside the object.",
    ],
    snippets: ["client-send", "do-message", "logic-lock"],
    docs: [
      { label: "webSocketMessage handler", href: "https://developers.cloudflare.com/durable-objects/api/base/#websocketmessage" },
      { label: "Storage API", href: "https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/" },
    ],
  },
  "WS unlock": {
    title: "Changing your mind",
    short: "Your sealed orders were deleted, so the round waits for you again.",
    hops: ["Browser", SKIPPED_WORKER_WS, "Durable Object", "Storage"],
    body:
      "Unsealing deleted your orders from the match's storage, so the round can't resolve until you seal again. The object told everyone else that you're deciding again.",
    snippets: ["logic-unlock", "do-save"],
    docs: [{ label: "Storage API", href: "https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/" }],
  },
  "WS resolved": {
    title: "One result, sent to everyone",
    short: "Every order was in, so the Durable Object resolved the round for all players at once.",
    hops: [
      "Durable Object",
      "Storage",
      { name: "Alarm", skipped: "Only matches with a round deadline set one", ifUsed: true },
      "Analytics Engine",
      { name: "Workflows", skipped: "Only a finished tournament match wakes a bracket", ifUsed: true },
      { name: "D1", skipped: "Only when an online match with signed-in players ends", ifUsed: true },
      { name: "KV", skipped: "Only when an online match with signed-in players ends", ifUsed: true },
      { name: "R2", skipped: "Only when a match ends", ifUsed: true },
      { name: "Queues", skipped: "Only play-by-mail matches send turn reports", ifUsed: true },
      "Every player",
    ],
    body:
      "The last commander sealed their orders, so the Durable Object ran the engine and resolved the round. It saved the new round before telling anyone, so a crash can never show players a result that wasn't stored. Then it sent each player their own view over their own socket.",
    more: [
      "viewFor() builds each player's message. It includes your own sealed orders and nobody else's.",
      "Chapter 2: when an online match ends, the object writes the result to D1 for every signed-in seat, reruns the leaderboard query once and publishes the answer to KV, all before it tells anyone. If D1 is unreachable it says so in this trace and tries again the next time someone connects. Both inserts use ON CONFLICT DO NOTHING, so a retry can't count a match twice.",
      "Chapter 3: in a match with a round deadline, saving the new round also moves the object's alarm to the next deadline, and the turn reports go on a queue instead of being sent here. When any match ends, the object gathers every round from its storage into one replay file and writes it to R2.",
    ],
    snippets: ["do-new-round", "analytics-orders", "do-notify", "do-record", "record-result", "sql-record", "do-archive", "r2-put", "do-broadcast"],
    docs: [
      { label: "Rules of Durable Objects", href: "https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/" },
      { label: "D1 batch()", href: "https://developers.cloudflare.com/d1/worker-api/d1-database/#batch" },
      { label: "Writing to KV", href: "https://developers.cloudflare.com/kv/api/write-key-value-pairs/" },
    ],
  },
  "WS update": {
    title: "Pushed by the Durable Object",
    short: "The Durable Object pushed this. Your browser didn't ask for it.",
    hops: ["Durable Object", "Browser"],
    body:
      "Another player joined, connected, left or sealed orders, and the Durable Object pushed the new state to every open socket. That's why the game uses WebSockets instead of polling: the server can speak first.",
    snippets: ["do-broadcast", "logic-view"],
    docs: [{ label: "WebSockets in Durable Objects", href: "https://developers.cloudflare.com/durable-objects/best-practices/websockets/" }],
  },

  // --- Chapter 2: players and data ---------------------------------------------
  "GET /api/me": {
    title: "Who's signed in",
    short: "The Worker looked up your session cookie in D1. No cookie means you're a guest.",
    hops: ["Browser", "Worker", { name: "D1", skipped: "There's no session cookie to look up", ifUsed: true }],
    body:
      "The browser sent the doe_session cookie with the request on its own. The Worker hashed it with SHA-256 and looked the hash up in D1 with one indexed query. D1 stores only hashes, so a copy of the database wouldn't let anyone sign in as you.",
    more: [
      "The cookie is HttpOnly, so no script on this page can read it, including the game's own code. That's why the session doesn't appear in what was sent below.",
      "The response also carries the Turnstile site key. It's public, since the browser needs it to draw the widget, but it changes from one deployment to the next, so it lives in a secret instead of the code.",
    ],
    snippets: ["sql-session", "sql-schema"],
    docs: [
      { label: "D1 overview", href: "https://developers.cloudflare.com/d1/" },
      { label: "Querying D1 from a Worker", href: "https://developers.cloudflare.com/d1/worker-api/" },
    ],
  },
  "POST /api/players": {
    title: "Sign-up behind Turnstile",
    short: "The Worker had Turnstile check the token from the widget, then created you in D1.",
    hops: ["Browser", "Worker", "Rate limit", "Turnstile", "D1"],
    body:
      "The widget in the form produced a token. On its own that proves nothing: the Worker sent it to Turnstile's siteverify API with the secret key, and only created anything once Turnstile said yes. The player and the first session went into D1 in one batch, which runs as a single transaction.",
    more: [
      "A real token also says which form and which hostname it was issued for, and the Worker checks both. Locally the game uses Cloudflare's test keys, which always pass and don't report either.",
      "Tokens expire after five minutes and can be redeemed once, so after a failed attempt the form resets the widget for a fresh one.",
      "Two people can race for the same callsign. The UNIQUE constraint on callsign_key decides, inside D1, and the loser gets a 409.",
      "The session cookie is HttpOnly (page scripts can't read it), Secure (HTTPS only) and SameSite=Lax (other sites can't send it with a POST).",
      "Chapter 3: before any of that, the Workers Rate Limiting binding counted the request against your IP address. A sign-up counts ten times as much as an ordinary request, so a script runs out of allowance after a handful.",
    ],
    snippets: ["client-turnstile", "worker-signup", "turnstile-verify", "sign-up", "worker-limit"],
    docs: [
      { label: "Turnstile server-side validation", href: "https://developers.cloudflare.com/turnstile/get-started/server-side-validation/" },
      { label: "Turnstile test keys", href: "https://developers.cloudflare.com/turnstile/troubleshooting/testing/" },
      { label: "D1 batch()", href: "https://developers.cloudflare.com/d1/worker-api/d1-database/#batch" },
    ],
  },
  "DELETE /api/session": {
    title: "Signing out",
    short: "The Worker deleted your session from D1 and cleared the cookie.",
    hops: ["Browser", "Worker", "Rate limit", "D1"],
    body:
      "Signing out deletes the session row, so the cookie stops working even if a copy of it survived somewhere, then tells the browser to forget it. The player and their match history stay in D1.",
    more: ["There's no password, so a signed-out callsign can't be signed back in to. Chapter 2 keeps it that simple on purpose."],
    snippets: ["sql-session"],
    docs: [{ label: "D1 overview", href: "https://developers.cloudflare.com/d1/" }],
  },
  "GET /api/leaderboard": {
    title: "Written once, read everywhere",
    short: "The leaderboard came from Workers KV, where the last finished match published it.",
    hops: ["Browser", "Worker", "KV", { name: "D1", skipped: "Only asked when KV has nothing yet", ifUsed: true }],
    body:
      "The leaderboard is a query across every player, which you don't want to run on every page view. So the match's Durable Object runs it once, when a match ends, and writes the answer to KV. Everyone else reads that copy, cached in their nearest data centre for up to a minute.",
    more: [
      "If nothing has been published yet, the Worker asks D1 directly, and the leaderboard says which one answered.",
      "KV suits data like this: read constantly, written rarely, and fine if it's a minute behind. Your own match history needs to be exact, so it comes straight from D1.",
    ],
    snippets: ["worker-leaderboard", "record-result", "sql-leaderboard"],
    docs: [
      { label: "How KV works", href: "https://developers.cloudflare.com/kv/concepts/how-kv-works/" },
      { label: "Choosing a storage option", href: "https://developers.cloudflare.com/workers/platform/storage-options/" },
    ],
  },
  "GET /api/me/matches": {
    title: "Your history, straight from D1",
    short: "The Worker read your last 20 finished matches from D1.",
    hops: ["Browser", "Worker", "D1"],
    body:
      "Your history is read straight from D1 every time, because it has to match what you just played. One SQL query joins the matches you were in with the other signed-in commanders in each, and an index on player_id keeps it fast as the table grows.",
    more: ["D1 is SQLite, so the tests (npm test) run these exact statements against Node's built-in SQLite."],
    snippets: ["sql-history", "sql-schema"],
    docs: [
      { label: "D1 overview", href: "https://developers.cloudflare.com/d1/" },
      { label: "Query JSON in D1", href: "https://developers.cloudflare.com/d1/sql-api/query-json/" },
    ],
  },

  // --- Chapter 3: play by mail -------------------------------------------------
  "WS deadline": {
    title: "An alarm ended the round",
    short: "The round's deadline passed, so the match's Durable Object woke itself and resolved it.",
    hops: [
      "Alarm",
      "Durable Object",
      "Storage",
      { name: "D1", skipped: "Only when an online match with signed-in players ends", ifUsed: true },
      { name: "R2", skipped: "Only when a match ends", ifUsed: true },
      { name: "Queues", skipped: "Only signed-in commanders can get turn reports", ifUsed: true },
      "Every player",
    ],
    body:
      "Nobody sent anything. When the round started, the Durable Object set an alarm for its deadline, and at that moment Cloudflare started the object, even if it had been asleep for days, and ran its alarm() method. That resolved the round with the orders that were sealed, and fleets without orders held.",
    more: [
      "Each object has one alarm. Saving a new round moves it to the next deadline in the same write as the match itself, so the two can't disagree after a crash.",
      "If alarm() throws, Cloudflare runs it again with backoff. That's why it first checks the deadline really has passed: a repeat finds the round already resolved and does nothing.",
      "Turn reports go on a queue, one message per signed-in commander, and the queue's consumer sends them. The round never waits for email.",
    ],
    snippets: ["do-alarm", "logic-deadline", "do-save", "do-new-round", "mail-report"],
    docs: [
      { label: "Durable Object alarms", href: "https://developers.cloudflare.com/durable-objects/api/alarms/" },
      { label: "Queues", href: "https://developers.cloudflare.com/queues/" },
    ],
  },
  "WS email": {
    title: "Orders that came by email",
    short: "A commander replied to their turn report. The Worker's email handler passed the orders to this match.",
    hops: ["Email Routing", "Worker", "Durable Object", "D1", "Storage", "Every player"],
    body:
      "Each turn report has its own reply address: orders, a plus sign, the match code and a random token, at the game's domain. Email Routing sent the reply to the Worker's email() handler, which read it with postal-mime and called the match's Durable Object. The object checked the token, checked in D1 that the email came from that seat's confirmed address, read the orders line by line and sealed them, just as if they'd come over a WebSocket.",
    more: [
      "Anything that can't be read seals nothing. The commander gets a receipt listing the problem lines, so nobody finds out after the deadline that half their orders were dropped.",
      "An email to a reply address the match doesn't know, or from the wrong sender, is rejected with setReject(). The sender's own mail server tells them, and the game never emails an address it can't vouch for.",
      "The receipt goes out through the same queue as turn reports.",
    ],
    snippets: ["mail-receive", "do-email", "mail-parse"],
    docs: [
      { label: "Email Workers", href: "https://developers.cloudflare.com/email-service/api/route-emails/email-handler/" },
      { label: "Subaddressing", href: "https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/#subaddressing" },
      { label: "postal-mime", href: "https://github.com/postalsys/postal-mime" },
    ],
  },
  "POST /api/me/email": {
    title: "An address, confirmed by email",
    short: "The Worker checked Turnstile, saved your address in D1 and queued a confirmation email.",
    hops: ["Browser", "Worker", "Rate limit", "Turnstile", "D1", "Queues"],
    body:
      "Your address went into D1 unconfirmed, with the hash of a random token, and a confirmation email carrying the token went on the queue. The queue's consumer sends it with Email Service. Nothing else is sent to the address until the link in it is used, so nobody can sign someone else up for mail.",
    more: [
      "One INSERT ... ON CONFLICT DO UPDATE both saves the address and enforces a 10-minute wait between confirmation emails: its WHERE clause only lets the update through if the last email went out before then. Zero rows changed means too soon.",
      "Turnstile checks this form too, with its own action, because each request sends an email to whatever address was typed.",
    ],
    snippets: ["worker-email", "set-email", "sql-set-email", "mail-produce", "mail-consume"],
    docs: [...PLAY_BY_MAIL_DOCS, { label: "Upsert in SQLite", href: "https://www.sqlite.org/lang_upsert.html" }],
  },
  "DELETE /api/me/email": {
    title: "Removing your address",
    short: "The Worker deleted your email address from D1.",
    hops: ["Browser", "Worker", "Rate limit", "D1"],
    body:
      "The address lives in its own table, so removing it is one DELETE that leaves nothing behind. Turn reports already on the queue are dropped too: the consumer looks the address up when it sends, and finds nothing.",
    snippets: ["sql-emails", "mail-consume"],
    docs: [{ label: "D1 overview", href: "https://developers.cloudflare.com/d1/" }],
  },
  "POST /api/email/confirm": {
    title: "Confirming an address",
    short: "The Worker matched the link's token to its hash in D1 and marked the address confirmed.",
    hops: ["Browser", "Worker", "Rate limit", "D1"],
    body:
      "The link in the confirmation email carried a random token, and D1 holds only its hash. One UPDATE ... RETURNING finds the row by that hash, checks the link is under a day old, marks the address confirmed and clears the hash so the link can't be used twice.",
    more: [
      "The link opens a page with a button instead of confirming on its own, because some mail apps open every link in an email to scan it.",
      "No session is needed. The token is the proof, so the link works on a phone that was never signed in.",
    ],
    snippets: ["sql-emails"],
    docs: [{ label: "D1 overview", href: "https://developers.cloudflare.com/d1/" }],
  },
  "POST /api/email/unsubscribe": {
    title: "One-click unsubscribe",
    short: "The Worker deleted the address that the link in your email belongs to.",
    hops: ["Browser", "Worker", "Rate limit", "D1"],
    body:
      "Every email carries an unsubscribe link and a List-Unsubscribe header. Mail apps that support one-click unsubscribe (RFC 8058) show their own button, which POSTs to the same URL with no cookies. Either way, the Worker deletes the address.",
    snippets: ["mail-consume"],
    docs: [{ label: "RFC 8058", href: "https://www.rfc-editor.org/rfc/rfc8058" }],
  },
  "DELETE /api/me": {
    title: "Deleting a player",
    short: "The Worker deleted your player, results, sessions and address from D1 in one batch, then republished the leaderboard.",
    hops: ["Browser", "Worker", "Rate limit", "D1", "KV"],
    body:
      "Sessions and the email address are deleted with the player by ON DELETE CASCADE. Results aren't, on purpose, so a second statement in the same batch deletes them, and the batch runs as one transaction. Then the leaderboard in KV is published again without you.",
    more: ["A match you're still in keeps your seat, and when it ends your result simply isn't recorded: the insert only adds players that still exist."],
    snippets: ["worker-delete-player", "delete-player", "sql-delete-player", "sql-record"],
    docs: [
      { label: "D1 batch()", href: "https://developers.cloudflare.com/d1/worker-api/d1-database/#batch" },
      { label: "Foreign keys in D1", href: "https://developers.cloudflare.com/d1/sql-api/foreign-keys/" },
    ],
  },
};

// --- Chapter 4: AI commanders ---------------------------------------------------

const AI_COMMANDER_LESSON: Lesson = {
  title: "An AI commander's turn",
  short: "An AI commander's Agent asked Workers AI for orders, checked them and sealed them in the match.",
  hops: [
    "Durable Object",
    "Agents SDK",
    { name: "D1", skipped: "The model is off, so there was no AI turn to count", ifUsed: true },
    { name: "Workers AI", skipped: "The rules commander gave these orders", ifUsed: true },
    { name: "AI Gateway", skipped: "AI_GATEWAY is empty, so the call went straight to Workers AI", ifUsed: true },
    "Engine",
    "Storage",
    "Every player",
  ],
  body:
    "When the round started, the match's Durable Object briefed this commander's Agent with what every player can see: the board, last round and the comms channel, never anyone's sealed orders. The Agent scheduled its planning with this.schedule(), so the match didn't wait, then asked a Workers AI model for orders through AI Gateway. JSON mode limited the answer to a schema listing each fleet's legal orders, and the Agent checked every one anyway before handing them to the match.",
  more: [
    "Each AI seat has its own Agent, named after the match and the faction. An Agent is a Durable Object with extras: scheduling with retries, and its own SQLite database, where this commander keeps a journal of each round. A retry finds the round in the journal and sends the same orders without asking the model again.",
    "D1 checks the game, match and creator allowances together. Only a successful reservation charges the daily count. If the model or the allowance check is unavailable, the rules commander chooses the orders.",
    "AI Gateway counts requests, tokens and cost. D1 caps daily turns. The game sets collectLog: false because prompts include what players wrote.",
    "The match's alarm is the safety net: if an AI commander hasn't answered 90 seconds after the round starts, the object seals the rules commander's orders for it.",
  ],
  snippets: ["do-brief", "agent-brief", "agent-plan", "agent-think", "defence-budget", "sql-ai-turn", "sql-charge", "commander-schema", "commander-parse", "do-ai-orders"],
  docs: AI_DOCS,
};

LESSONS["WS ai"] = AI_COMMANDER_LESSON;

LESSONS["WS say"] = {
  title: "The comms channel",
  short: "Your message went to the match's Durable Object, which sent it to every seat.",
  hops: ["Browser", SKIPPED_WORKER_WS, "Durable Object", "Storage", "Every player"],
  body:
    "Messages travel on the same WebSocket as orders. The Durable Object cleaned the text, checked you speak for that faction and aren't posting too fast, kept it with the last 40 messages in the match's storage, and sent it to everyone. AI commanders read the latest ones at the start of each round.",
  more: [
    "AI commanders see player messages inside a tagged block, with instructions to treat them as claims, not commands. Someone can still try to talk a commander into a bad move, which is diplomacy, but nothing they write can change what the model is allowed to answer: the JSON schema only lists legal orders.",
  ],
  snippets: ["logic-say", "commander-prompt"],
  docs: [{ label: "WebSockets in Durable Objects", href: "https://developers.cloudflare.com/durable-objects/best-practices/websockets/" }],
};

LESSONS["WS message"] = {
  ...LESSONS["WS say"],
  short: "Someone posted on the comms channel, and the Durable Object pushed it to every seat.",
  hops: ["Durable Object", "Every player"],
};

const bracketLesson: Lesson = {
  title: "A bracket that remembers the winners",
  short: "D1 keeps the public draw. The last entry starts a Workflow for the whole tournament.",
  hops: ["Browser", "Worker", "D1"],
  body: "Registration order sets the seeds. Each match starts with two reserved seats and a deadline. When a match finishes, its Durable Object sends an event to the Workflow. The Workflow reads the saved result and pairs the winners in bracket order, even when the matches finish out of order.",
  more: [
    "The Workflow saves the codes in a step before starting matches. If a step retries, the same codes lead back to the same Durable Objects.",
    "Analytics Engine gets one point per fleet after the round resolves. At the end it gets each faction's first round with its final result. That lets you compare openings without storing callsigns in the dataset.",
    "Anyone can follow the draw. The organiser page uses Cloudflare Access to decide who may open registration.",
  ],
  snippets: ["wrangler-tournaments", "worker-tournaments", "workflow-stage", "workflow-result", "do-notify", "analytics-orders", "organiser-access"],
  docs: [
    { label: "Workflow events", href: "https://developers.cloudflare.com/workflows/build/events-and-parameters/" },
    { label: "Analytics Engine SQL", href: "https://developers.cloudflare.com/analytics/analytics-engine/sql-api/" },
    { label: "Access paths", href: "https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/" },
  ],
};
LESSONS["GET /api/tournaments"] = bracketLesson;
LESSONS["GET /api/tournaments/:id"] = bracketLesson;
LESSONS["POST /api/tournaments/:id"] = {
  ...bracketLesson,
  hops: [...bracketLesson.hops, { name: "Workflows", ifUsed: true, skipped: "The field hasn't just filled" }],
};

export const TIMER_NOTE = {
  body:
    "Engine time reads 0 ms. Deployed Workers only advance timers after I/O, a defence against Spectre-style attacks, so pure computation always measures 0 ms on Cloudflare. Locally the clock does run, but the engine finishes in well under a millisecond.",
  href: "https://developers.cloudflare.com/workers/runtime-apis/performance/",
};
