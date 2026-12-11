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
    hops: ["Browser", "Worker", { name: "D1", skipped: "Only asked when you have a session cookie", ifUsed: true }, "KV", "Durable Object", "Storage"],
    body:
      "The Worker picked a six-character code and called env.MATCH.getByName(code). Every call with that name, from anywhere in the world, reaches the same single instance, so the match has exactly one copy and it lives there. The object saved the match in its own storage and returned your seat token.",
    more: [
      "The Worker calls create() on the object over RPC. If that code is already in use, the object answers with a 409 and the Worker tries another code.",
      "The object stores only a SHA-256 hash of the token. The token itself exists in one place, this browser's localStorage, so a reload reconnects you to the same seat. It's hidden below for the same reason you'd hide a password.",
      "Chapter 2: if you're signed in, the Worker looks up your session in D1 first, so your seat is tied to your player and the result can be recorded. It also reads the map from KV and hands the match its own copy, so publishing a new map later can't change a game in progress.",
    ],
    snippets: ["worker-create", "do-create", "wrangler-do"],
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
    hops: ["Browser", "Worker", { name: "D1", skipped: "Only asked when you have a session cookie", ifUsed: true }, "Durable Object", "Storage"],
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
    hops: ["Browser", "Worker", "Durable Object"],
    body:
      "The Worker checked the request and passed the upgrade to the match's Durable Object, which accepted it with ctx.acceptWebSocket(). That is the Hibernation API: while nobody is sending orders, the object can leave memory and the connection stays open. Hibernated objects aren't billed for duration. The first message is your view of the match.",
    more: [
      "The Worker only checks that this is a WebSocket upgrade with a token, then calls the object's fetch(). The object hashes the token, compares it with the hashes it stored and works out which fleets you command.",
      "From here on, messages on this socket go straight to the Durable Object. The Worker isn't involved again until you reconnect.",
    ],
    snippets: ["worker-socket", "do-accept", "client-connect"],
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
      { name: "D1", skipped: "Only when an online match with signed-in players ends", ifUsed: true },
      { name: "KV", skipped: "Only when an online match with signed-in players ends", ifUsed: true },
      "Every player",
    ],
    body:
      "The last commander sealed their orders, so the Durable Object ran the engine and resolved the round. It saved the new round before telling anyone, so a crash can never show players a result that wasn't stored. Then it sent each player their own view over their own socket.",
    more: [
      "viewFor() builds each player's message. It includes your own sealed orders and nobody else's.",
      "Chapter 2: when an online match ends, the object writes the result to D1 for every signed-in seat, reruns the leaderboard query once and publishes the answer to KV, all before it tells anyone. If D1 is unreachable it says so in this trace and tries again the next time someone connects. Both inserts use ON CONFLICT DO NOTHING, so a retry can't count a match twice.",
    ],
    snippets: ["do-record", "record-result", "sql-record", "do-broadcast"],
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
    hops: ["Browser", "Worker", "Turnstile", "D1"],
    body:
      "The widget in the form produced a token. On its own that proves nothing: the Worker sent it to Turnstile's siteverify API with the secret key, and only created anything once Turnstile said yes. The player and the first session went into D1 in one batch, which runs as a single transaction.",
    more: [
      "A real token also says which form and which hostname it was issued for, and the Worker checks both. Locally the game uses Cloudflare's test keys, which always pass and don't report either.",
      "Tokens expire after five minutes and can be redeemed once, so after a failed attempt the form resets the widget for a fresh one.",
      "Two people can race for the same callsign. The UNIQUE constraint on callsign_key decides, inside D1, and the loser gets a 409.",
      "The session cookie is HttpOnly (page scripts can't read it), Secure (HTTPS only) and SameSite=Lax (other sites can't send it with a POST).",
    ],
    snippets: ["client-turnstile", "worker-signup", "turnstile-verify", "sign-up"],
    docs: [
      { label: "Turnstile server-side validation", href: "https://developers.cloudflare.com/turnstile/get-started/server-side-validation/" },
      { label: "Turnstile test keys", href: "https://developers.cloudflare.com/turnstile/troubleshooting/testing/" },
      { label: "D1 batch()", href: "https://developers.cloudflare.com/d1/worker-api/d1-database/#batch" },
    ],
  },
  "DELETE /api/session": {
    title: "Signing out",
    short: "The Worker deleted your session from D1 and cleared the cookie.",
    hops: ["Browser", "Worker", "D1"],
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
};

export const TIMER_NOTE = {
  body:
    "Engine time reads 0 ms. Deployed Workers only advance timers after I/O, a defence against Spectre-style attacks, so pure computation always measures 0 ms on Cloudflare. Locally the clock does run, but the engine finishes in well under a millisecond.",
  href: "https://developers.cloudflare.com/workers/runtime-apis/performance/",
};
