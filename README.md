# Dominion of the Edge

> **Unofficial.** An independent project by damonll, made to make learning the Cloudflare platform a little more fun. It isn't affiliated with or endorsed by Cloudflare, Inc.

A space strategy game for learning the Cloudflare developer platform. Two to four commanders give secret orders at the same time, every order resolves at once, and the game shows you which part of Cloudflare handled each step. The rules are a simplified version of the board game Diplomacy.

Play it at [dominionoftheedge.dev](https://dominionoftheedge.dev). The source is at [github.com/damonll/dominionoftheedge](https://github.com/damonll/dominionoftheedge).

The project is written in chapters, and each one adds to the same game. [Defending the Edge](docs/06-defending-the-edge.md) adds fair-use controls and a private daily cost report to the game and its [tournaments](docs/05-tournaments.md). Start with the [field manual](docs/README.md). Finished chapters are tagged in git, starting with `chapter-2`.

## Run it locally

You need Node.js 22.13 or later. The database, the key-value store, the Durable Objects, the queue and the bucket all run on your machine. The AI commanders' model doesn't: Workers AI runs on Cloudflare even during development, so the dev server needs `npx wrangler login` first. Without a Cloudflare account, put `DOE_AI_MODEL=` in `.env` (copied from `.env.example`), and AI seats are played by a rules commander instead. [Chapter 4](docs/04-ai-commanders.md#npm-run-dev-needs-a-login-now) explains.

```sh
npm install
cp .dev.vars.example .dev.vars   # Turnstile test keys, so sign-up works locally
npm run db:migrate:local         # create the tables in the local D1 database
npm run maps:publish:local       # put the map in local Workers KV
npm run dev
```

Open the URL Vite prints, usually <http://localhost:5173>. The Cloudflare Vite plugin runs the Worker inside workerd, the same open-source runtime Cloudflare uses in production, so the API behaves locally the way it does when deployed.

Copying `.dev.vars` and publishing the map are optional. Without `.dev.vars`, sign-up is turned off but guests can still play. Without a published map, the Worker falls back to the copy bundled with it. The migrations aren't optional: without the tables, sign-up and the leaderboard fail.

Email is off until you set `DOE_EMAIL_DOMAIN` in `.env` (copied from `.env.example`). Locally any domain works, because nothing is sent: the dev server prints each email and saves it under `.wrangler/tmp/email/`. [Chapter 3](docs/03-play-by-mail.md#exercise-a-round-by-email) shows how to reply to one.

To play a full bracket locally, run `node scripts/smoke-tournaments.mjs http://localhost:5173` in another terminal. It needs the local migrations and Turnstile test keys. Open **Tournaments** to see the results. The [exercise](docs/05-tournaments.md#exercise-play-a-whole-bracket) explains how it works.

## Deploy your own copy

Everything the game uses is available on the Workers Free plan, with one exception: Email Sending to anyone other than your own verified addresses needs Workers Paid. Email is optional, and the game works without it. Workers AI includes 10,000 neurons a day on both plans. On Workers Free, AI turns past that fail and the rules commander plays instead.

1. Log in with `npx wrangler login`.
2. Optional: copy `.env.example` to `.env`. Set `CLOUDFLARE_ACCOUNT_ID` so Wrangler never asks which account to use, and `DOE_CUSTOM_DOMAINS` if you want the game on your own domain. Without custom domains it's served on your `workers.dev` subdomain.
3. In the Cloudflare dashboard, go to **Turnstile** and add a widget in Managed mode. Add the hostname the game will be served on, such as `dominion-of-the-edge.<your-subdomain>.workers.dev` or your custom domains.
4. Copy `.secrets.example` to `.secrets` and paste in the widget's site key and secret key.
5. Deploy for the first time with the secrets:

   ```sh
   npm run build
   npx wrangler deploy --secrets-file .secrets
   ```

   Wrangler creates the D1 database and the KV namespace in your account, because `wrangler.jsonc` names them without IDs. If it asks whether to connect an existing KV namespace or create one, choose to create one. It may offer to write the new IDs into `wrangler.jsonc`. You can keep or discard that change, since later deploys find the same resources either way. Once the deploy succeeds you can delete `.secrets`, because the keys now live on the Worker.
6. Create the tables and publish the map:

   ```sh
   npm run db:migrate
   npm run maps:publish
   ```

7. Optional, for turn reports by email: set `DOE_EMAIL_DOMAIN` in `.env` to a domain on the same account, onboard it to Email Sending, enable Email Routing and turn on subaddressing. [Chapter 3](docs/03-play-by-mail.md#deploy-your-own-copy) has the steps. You can also set your own rate limits in `DOE_RATE_LIMIT_API` and `DOE_RATE_LIMIT_MAIL`.
8. Optional, for AI commanders: set `DOE_AI_DAILY_TURNS` in `.env` to cap the model calls per day, and `DOE_AI_GATEWAY` to an AI Gateway you created with a rate limit. The defaults stay inside Workers AI's free daily allowance. [Chapter 4](docs/04-ai-commanders.md#deploy-your-own-copy) has the details.
9. For tournaments, protect `/api/organiser` with Access and set `DOE_ACCESS_ISSUER` and `DOE_ACCESS_AUD` in `.env`. The page stays closed without both. [Chapter 5](docs/05-tournaments.md#deploy-your-own-copy) covers the policy and the order of the upgrade.
10. When upgrading from Chapter 5, run `npm run db:migrate` before `npm run deploy`. [Chapter 6](docs/06-defending-the-edge.md) explains the new reservations, optional checks and dashboard.

To see the logs, open your Worker in the dashboard and go to **Observability**, or stream them with `npx wrangler tail`.

## Where settings and secrets live

None of these are committed, so the repo works for any account.

| Setting | Where it lives |
|---|---|
| Turnstile test keys for local dev | `.dev.vars`, copied from `.dev.vars.example` |
| Account ID, custom domains, email domain, rate limits, AI settings and Access issuer and audience | `.env`, copied from `.env.example` |
| Turnstile site key and secret key | Secrets on your Worker. The first deploy uploads them from `.secrets`. Change one later with `npx wrangler secret put TURNSTILE_SECRET_KEY`. |
| D1 database, KV namespace, queue and R2 bucket IDs | Your Cloudflare account. Wrangler looks them up on every deploy. |

`wrangler.jsonc` lists the two Turnstile secrets under `secrets.required`, so `wrangler deploy` refuses to ship a Worker that's missing either one.

Before you commit, run `npm run check:public`. It scans every file that would be committed for API tokens, private keys, Turnstile keys, account and resource IDs in the Wrangler config, and home-directory paths. To check for your own values too, such as your account ID or email address, list them one per line in `.public-denylist`, which is gitignored. `npm run check:public:history` runs the same checks over every commit.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server with the Worker running in workerd. |
| `npm test` | Run the rules engine, match rules, AI commander, email, SQL, map and code excerpt tests with Vitest. |
| `npm run typecheck` | Type-check the browser, Worker and engine code. |
| `npm run build` | Build the app and the Worker into `dist/`. |
| `npm run deploy` | Build, then deploy with Wrangler. See [Deploy your own copy](#deploy-your-own-copy) first. |
| `npm run db:migrate:local`, `npm run db:migrate` | Apply the SQL files in `migrations/` to the local or the deployed D1 database. |
| `npm run maps:check` | Validate the maps in `maps/`. |
| `npm run maps:publish:local`, `npm run maps:publish` | Validate the map, then write it to local or deployed Workers KV. The game picks it up within about a minute, with no deploy. |
| `npm run check:public` | Check that nothing private is about to be committed. |
| `npm run art` | Convert the images in `art/raw/` into the WebP files the game uses. |
| `npm run cf-typegen` | Regenerate the `Env` types from `wrangler.jsonc`. |
| `node scripts/smoke-match.mjs <url>` | Check a running copy end to end: create a match, join it, connect two WebSockets and resolve a round. |
| `node scripts/smoke-players.mjs <url>` | Check sign-up, sessions, the leaderboard and match history. Against a deployed copy it only runs the checks that don't create players. |
| `node scripts/smoke-mail.mjs <url>` | Check deadlines, email, the queue, replays and rate limits. Locally it plays a two-round match by email and takes about two minutes. Against a deployed copy it only makes requests that change nothing. |
| `node scripts/smoke-ai.mjs <url> [rounds] [ai seats]` | Play a local match against AI commanders over real WebSockets and print what each AI turn cost. It uses real Workers AI turns. |
| `node scripts/smoke-tournaments.mjs <url>` | Play a four-seat tournament on localhost. On a deployed site, check the public register and organiser sign-in without writing data. |
| `node scripts/smoke-defence.mjs <url>` | On localhost, create a guest lobby and check its expiry and connection. On a deployed site, check response headers and the private dashboard. |
| `npm run costs` | Read the deployed game's usage and generate `.wrangler/daily-costs.html`. Requires a Wrangler login and account settings. |
| `npm run costs -- --sync` | Also refresh the seven-day view at `/api/organiser?view=costs` using aggregate readings in D1. |
| `node scripts/ws.mjs <url> <code> <token> '<json>' [--wait <seconds>]` | Send messages over a match's WebSocket and print the replies. `--wait` keeps listening for messages the match pushes later. Used in the exercises for [Chapter 1](docs/01-online-matches.md#exercise-try-the-chapter-0-cheat-again), [Chapter 2](docs/02-players-and-data.md#exercise-follow-your-data), [Chapter 3](docs/03-play-by-mail.md#exercise-a-round-by-email) and [Chapter 4](docs/04-ai-commanders.md#exercise-a-match-against-the-broker). |

## How the code is laid out

| Path | What's in it |
|---|---|
| `engine/` | The rules, in plain TypeScript with no browser or Cloudflare code. Both the browser and the Worker import it. |
| `worker/` | The Worker, a Hono API with zod validation and a per-request trace, the `Match` Durable Object in `worker/match.ts`, and the `Commander` Agent for AI seats in `worker/commander.ts`. The match rules are in `worker/match-logic.ts`, and the AI commanders' prompt, schema and rules commander in `worker/commander-logic.ts`. Players, history, maps, email addresses, outgoing mail, incoming mail, replays and rate limits have a file each. |
| `shared/` | Types shared by the Worker and the browser. |
| `src/` | The React app. Lesson text is in `src/lessons.ts`, the chapter briefings are in `src/chapters.ts`, and the WebSocket client is `src/match-client.ts`. |
| `maps/` | Map files. They're bundled with the Worker as a fallback and published to Workers KV. |
| `migrations/` | The D1 schema, as numbered SQL files. |
| `tools/` | Build-time code. `tools/snippets.ts` pulls the code excerpts shown in the Signal log out of the source files, from `#region snippet:` markers. |
| `art/` | Image prompts, the generation log and the raw images (not committed). |
| `scripts/` | Art generation and conversion, the smoke tests, `ws.mjs` and `check-public.mjs`. |
| `docs/` | The chapter guides, the rules and the accessibility notes. |
| `wrangler.jsonc` | The Cloudflare configuration, with no account-specific values in it. |

## Accessibility

Colour is never the only signal in the game. Factions have their own shapes, outcomes have icons and line styles, and the default palette stays distinguishable under the common types of colour blindness. Details are in [docs/accessibility.md](docs/accessibility.md).

## License and trademarks

The code is released under the [MIT License](LICENSE). The license doesn't grant any rights to Cloudflare's trademarks. Cloudflare and the names of Cloudflare products are trademarks of Cloudflare, Inc. The game uses product names to say what runs where, and it doesn't use any Cloudflare logos.
