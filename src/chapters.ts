// The field manual: one briefing per chapter. Shown in the Field Manual modal,
// on the title screen chips and in the roadmap under the Signal log.
//
// Doc links use each page's final URL, after any redirects.

export type ChapterStatus = "done" | "current" | "next" | "planned";

export interface Service {
  name: string;
  /** What the product is, in one sentence. */
  what: string;
  /** The job it does in this game. */
  role: string;
  href: string;
}

export interface Chapter {
  n: number;
  title: string;
  status: ChapterStatus;
  patch: string;
  /** What changes in the game when this chapter lands. */
  summary: string;
  services: Service[];
  /** A short callout: the flaw this chapter leaves, or the one it fixes. */
  note?: { title: string; body: string };
  /** Built chapters only: how to see the services in the running game. */
  tryIt?: string;
  files?: string[];
}

export const STATUS_LABEL: Record<ChapterStatus, { icon: string; text: string }> = {
  done: { icon: "✓", text: "Built in" },
  current: { icon: "▶", text: "Playable now" },
  next: { icon: "◆", text: "Next chapter" },
  planned: { icon: "○", text: "Planned" },
};

export const CHAPTERS: Chapter[] = [
  {
    n: 0,
    title: "Workers and static assets",
    status: "done",
    patch: "patch-00-launch",
    summary:
      "The foundation every later chapter builds on. One Worker serves the React app as static files and answers the API routes. In Chapter 0 the browser kept the game and the Worker only resolved rounds.",
    services: [
      {
        name: "Workers",
        what: "Your code, running in Cloudflare data centres around the world and starting in milliseconds.",
        role: "A small Hono API in worker/index.ts. It validates every request with zod before anything else runs. In Chapter 0 it also ran the rules engine.",
        href: "https://developers.cloudflare.com/workers/",
      },
      {
        name: "Static Assets",
        what: "The files from your build, served by the same Worker and cached close to each player.",
        role: "The page, the scripts, the art and the fonts. These requests never start the Worker, so they cost nothing.",
        href: "https://developers.cloudflare.com/workers/static-assets/",
      },
    ],
    tryIt:
      "The page load and GET /api/map at the bottom of the Signal log are this chapter at work. Pick either one to see the route it took and the code that handled it.",
    note: {
      title: "The flaw Chapter 1 fixed",
      body: "In Chapter 0 nothing was stored on the server. The browser kept the game and sent all of it with every request, so a player could edit the state before sending it. The Chapter 0 guide in docs/ shows the cheat that allowed.",
    },
    files: ["wrangler.jsonc", "worker/index.ts", "engine/adjudicate.ts"],
  },
  {
    n: 1,
    title: "Online matches",
    status: "done",
    patch: "patch-01-station",
    summary:
      "Each commander plays from their own device. Every match lives in its own Durable Object, and everyone sees the round resolve at the same moment. Pass and play and sandbox still work, and those matches live in a Durable Object too.",
    services: [
      {
        name: "Durable Objects",
        what: "A single instance, with its own storage, for every ID you choose. Every request for that ID reaches the same instance.",
        role: "One Durable Object per match holds the board and the sealed orders. It's the only copy that counts, so nobody can change the game from their browser.",
        href: "https://developers.cloudflare.com/durable-objects/",
      },
      {
        name: "WebSockets",
        what: "A connection that stays open so the server can push updates as they happen.",
        role: "Players see who has sealed their orders and get the result the moment the round resolves. With the Hibernation API, a match waiting on a slow player isn't billed for duration while it sits idle.",
        href: "https://developers.cloudflare.com/durable-objects/best-practices/websockets/",
      },
    ],
    tryIt:
      "Create an online match and open the join link in a second browser or on your phone. Seal your orders and watch the other window update. Then press Expand on the Signal log to follow each message from your browser to the Durable Object, with the code that handled it.",
    note: {
      title: "Fixes the Chapter 0 flaw",
      body: "The browser sends only its own orders. The Durable Object keeps the state and runs the same engine, so the server decides what happened.",
    },
    files: ["worker/match.ts", "worker/match-logic.ts", "src/match-client.ts", "wrangler.jsonc"],
  },
  {
    n: 2,
    title: "Players and data",
    status: "done",
    patch: "patch-02-archive",
    summary:
      "Sign up with a callsign and your online matches are recorded. A leaderboard ranks every signed-in commander, and the map can change without redeploying the Worker. Guests can still play everything.",
    services: [
      {
        name: "D1",
        what: "Cloudflare's SQL database, built on SQLite.",
        role: "Players, their sessions and every finished online match with a signed-in commander, queried with ordinary SQL. Your match history is read straight from it.",
        href: "https://developers.cloudflare.com/d1/",
      },
      {
        name: "Workers KV",
        what: "A key-value store for data that's read far more often than it's written, cached around the world.",
        role: "The map and the published leaderboard. A new map is one write with no deploy, and the leaderboard is worked out once per finished match instead of once per view.",
        href: "https://developers.cloudflare.com/kv/",
      },
      {
        name: "Turnstile",
        what: "A check that tells people from bots, usually without asking them to solve a puzzle.",
        role: "Protects sign-up, so a script can't fill the leaderboard with made-up commanders. Guests can still create and join matches without it.",
        href: "https://developers.cloudflare.com/turnstile/",
      },
    ],
    tryIt:
      "Sign up on the title screen: Turnstile checks you're a person, then the Worker creates your callsign in D1. Play an online match to the end while signed in, then open the leaderboard. The match's Durable Object recorded the result in D1 and published the leaderboard to KV. Pick each request in the Signal log to see which service answered.",
    note: {
      title: "The flaw Chapter 3 fixed",
      body: "Every commander had to be online at once. A round waited until everyone had sealed their orders, so one player who never came back stalled the match. Chapter 3 gives each round a deadline.",
    },
    files: ["migrations/0001_players_and_history.sql", "worker/players.ts", "worker/history.ts", "worker/maps.ts", "worker/sql.ts", "maps/the-rim.json"],
  },
  {
    n: 3,
    title: "Play by mail",
    status: "done",
    patch: "patch-03-relay",
    summary:
      "Slow games that run over days, the way Diplomacy was played by post. Online matches can give each round a deadline. Signed-in commanders can get a turn report by email every round and reply with their orders, and every finished match is archived as a replay.",
    services: [
      {
        name: "Alarms",
        what: "A Durable Object can set a time to wake itself up, even with nobody connected.",
        role: "At the round deadline the match wakes and resolves the round with the orders that are in. Fleets without orders hold.",
        href: "https://developers.cloudflare.com/durable-objects/api/alarms/",
      },
      {
        name: "Email Service",
        what: "Send email from a Worker, and route incoming email to a Worker.",
        role: "Sends turn reports and receipts, and hands replies to the Worker's email() handler, which seals the orders in them.",
        href: "https://developers.cloudflare.com/email-service/",
      },
      {
        name: "Queues",
        what: "A message queue between Workers, with batching and automatic retries.",
        role: "Resolving a round puts one message per commander on a queue, so the round never waits for email, and a failed send is retried later.",
        href: "https://developers.cloudflare.com/queues/",
      },
      {
        name: "R2",
        what: "S3-compatible object storage with no egress fees.",
        role: "A replay file for every finished match, ready to download or share.",
        href: "https://developers.cloudflare.com/r2/",
      },
      {
        name: "Rate Limiting",
        what: "Counters your Worker can check, per key, in each Cloudflare location.",
        role: "Each IP address can only make so many changes a minute, and costly ones like sign-ups count more. The real limits stay out of the code.",
        href: "https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/",
      },
    ],
    tryIt:
      "Sign up, then add and confirm your email address under Account. Create an online match with a 5-minute deadline and take the other seat in a private window. Seal orders in one window only and wait: the match's alarm resolves the round at the deadline, and the Signal log shows it. Reply to the turn report in your inbox with orders and watch the other window update. When the match ends, download its replay from R2.",
    note: {
      title: "The flaw Chapter 4 fixed",
      body: "Every seat needed a person. A commander who stopped replying held every round until the match ended. Chapter 4 fills empty seats with AI commanders, and hands abandoned ones to an AI stand-in.",
    },
    files: ["worker/match.ts", "worker/mail.ts", "worker/inbox.ts", "worker/orders-text.ts", "worker/archive.ts", "worker/limits.ts", "migrations/0002_email.sql"],
  },
  {
    n: 4,
    title: "AI commanders",
    status: "done",
    patch: "patch-04-navigator",
    summary:
      "Play against AI commanders, or fill the seats nobody took. Each one reads the board, talks on the match's comms channel and gives its own orders. A commander who misses two deadlines in a row gets an AI stand-in until they come back. Matches with AI commanders aren't ranked.",
    services: [
      {
        name: "Agents SDK",
        what: "A framework for stateful agents built on Durable Objects, with their own SQLite database, scheduling and retries.",
        role: "Each AI commander is an Agent. The match briefs it every round, it schedules its own planning so the match never waits, and it keeps a journal of what it planned and promised.",
        href: "https://developers.cloudflare.com/agents/",
      },
      {
        name: "Workers AI",
        what: "AI models running on Cloudflare's GPUs, called through a binding in your Worker.",
        role: "A Llama model reads the board and the comms and picks each fleet's order. JSON mode limits it to a schema listing only legal orders, and the engine checks them all again, so an AI commander can't cheat.",
        href: "https://developers.cloudflare.com/workers-ai/",
      },
      {
        name: "AI Gateway",
        what: "One place to measure, cache and rate limit the calls your app makes to AI models.",
        role: "Its analytics show requests, tokens and cost. D1 caps the daily turns. The game asks the gateway not to log the requests because prompts include what players wrote.",
        href: "https://developers.cloudflare.com/ai-gateway/",
      },
    ],
    tryIt:
      "Choose Online, then 1 AI opponent. Press You on the faction you want and start the match. The Signal log shows the match briefing each commander's Agent, then each AI turn: the D1 allowance check, the Workers AI call with its tokens, and the orders being checked. Say something on the comms channel and see how the commanders answer next round.",
    note: {
      title: "What Chapter 5 added",
      body: "A match can now earn you a place in the next round of a tournament.",
    },
    files: ["worker/commander.ts", "worker/commander-logic.ts", "worker/match.ts", "worker/match-logic.ts", "migrations/0003_ai_usage.sql", "wrangler.jsonc"],
  },
  {
    n: 5,
    title: "Tournaments",
    status: "done",
    patch: "patch-05-citadel",
    summary: "Four or eight commanders play head to head. Win your match to advance. If you draw, the earlier entrant goes through.",
    tryIt: "Open Tournaments and pick a bracket. Enter with your callsign or follow the results. When the last seat fills, open the Signal log to see how the matches start. Each resolved round also shows the orders sent to Analytics Engine.",
    files: ["worker/tournament-workflow.ts", "worker/bracket.ts", "worker/analytics.ts", "worker/organiser.ts", "worker/match.ts", "migrations/0004_tournaments.sql"],
    services: [
      {
        name: "Workflows",
        what: "Multi-step jobs that keep their progress, retry failed steps and can sleep for hours or days.",
        role: "Each tournament is one workflow: seed the bracket, start the matches, wait for results and advance the winners.",
        href: "https://developers.cloudflare.com/workflows/",
      },
      {
        name: "Analytics Engine",
        what: "Write events from a Worker at high volume and query them with SQL.",
        role: "Records every order so you can ask which openings win most often.",
        href: "https://developers.cloudflare.com/analytics/analytics-engine/",
      },
      {
        name: "Access",
        what: "Part of Cloudflare One. It puts a login in front of an application, with no VPN.",
        role: "Only organisers can reach the tournament admin pages.",
        href: "https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/",
      },
    ],
  },
  {
    n: 6,
    title: "Defending the Edge",
    status: "current",
    patch: "patch-06-watch",
    summary: "A busy player can start another game after a quick check. If the model budget runs out, a rules commander takes over so the match keeps going.",
    services: [
      { name: "WAF", what: "Rules that filter requests before they reach the game.", role: "The guide covers optional zone rules for browser traffic. The game handles checks on its API itself.", href: "https://developers.cloudflare.com/waf/custom-rules/" },
      { name: "Turnstile", what: "A browser check verified by the Worker.", role: "After several starts in quick succession, the setup page asks for a check without losing your choices.", href: "https://developers.cloudflare.com/turnstile/get-started/server-side-validation/" },
      { name: "Rate Limiting", what: "Approximate counters at the Cloudflare location serving a request.", role: "The Worker checks match starts and reconnections. D1 keeps the daily model budgets and each match counts messages on its sockets.", href: "https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/" },
      { name: "Workers Logs", what: "Searchable events from the Worker.", role: "Operators can look for expired games and failed turns. Analytics Engine counts the checks, and the private cost page shows daily estimates.", href: "https://developers.cloudflare.com/workers/observability/logs/workers-logs/" },
    ],
    tryIt: "Start a match against one AI commander. In the Signal log, open POST /api/matches, the connection and the AI turn. Look for the rate check, the alarm and the D1 reservation. The badge on the map tells you who last chose the orders.",
    files: ["worker/defence.ts", "worker/match.ts", "worker/commander.ts", "worker/costs.ts", "scripts/costs.mjs", "public/_headers"],
  },
];

export const serviceNames = (c: Chapter) => c.services.map((s) => s.name).join(" · ");
