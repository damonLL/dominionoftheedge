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
    status: "current",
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
      title: "What Chapter 3 fixes",
      body: "Every commander still has to be online at once. A round waits until everyone has sealed their orders, so one player who never comes back stalls the match. Chapter 3 gives each round a deadline.",
    },
    files: ["migrations/0001_players_and_history.sql", "worker/players.ts", "worker/history.ts", "worker/maps.ts", "worker/sql.ts", "maps/the-rim.json"],
  },
  {
    n: 3,
    title: "Play by mail",
    status: "next",
    patch: "patch-03-relay",
    summary:
      "Slow games that run over days, the way Diplomacy was played by post. Each round has a deadline, turn reports arrive by email and finished matches are archived.",
    services: [
      {
        name: "Alarms",
        what: "A Durable Object can set a time to wake itself up, even with nobody connected.",
        role: "At the round deadline the match resolves with whatever orders have arrived.",
        href: "https://developers.cloudflare.com/durable-objects/api/alarms/",
      },
      {
        name: "Email Service",
        what: "Send email from a Worker, and route incoming email to a Worker.",
        role: "Each commander gets a turn report after every round and can reply with their next orders.",
        href: "https://developers.cloudflare.com/email-service/",
      },
      {
        name: "Queues",
        what: "A message queue between Workers, with batching and automatic retries.",
        role: "Resolving a round puts one message per player on a queue, so sending reports never slows the round down.",
        href: "https://developers.cloudflare.com/queues/",
      },
      {
        name: "R2",
        what: "S3-compatible object storage with no egress fees.",
        role: "A replay file for every finished match, ready to download or share.",
        href: "https://developers.cloudflare.com/r2/",
      },
    ],
  },
  {
    n: 4,
    title: "AI commanders",
    status: "planned",
    patch: "patch-04-navigator",
    summary: "Fill empty seats with AI commanders that read the board, negotiate with other players and write their own orders.",
    services: [
      {
        name: "Agents SDK",
        what: "A framework for stateful agents built on Durable Objects, with memory, scheduling and live connections.",
        role: "Each AI commander is an Agent that remembers earlier rounds and the promises other players made to it.",
        href: "https://developers.cloudflare.com/agents/",
      },
      {
        name: "Workers AI",
        what: "AI models running on Cloudflare's GPUs, called through a binding in your Worker.",
        role: "The model that studies the board and chooses orders. The engine still checks every order, so an AI commander can't cheat.",
        href: "https://developers.cloudflare.com/workers-ai/",
      },
      {
        name: "AI Gateway",
        what: "One place to log, cache, rate-limit and measure the calls your app makes to AI models.",
        role: "Shows what each commander was asked, what it answered and what that cost.",
        href: "https://developers.cloudflare.com/ai-gateway/",
      },
    ],
  },
  {
    n: 5,
    title: "Tournaments",
    status: "planned",
    patch: "patch-05-citadel",
    summary: "Brackets that run for days, statistics from every game played and a private area for organisers.",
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
];

export const serviceNames = (c: Chapter) => c.services.map((s) => s.name).join(" · ");
