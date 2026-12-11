# Chapter 0: Workers and static assets

In this chapter the whole game runs on one Worker. Cloudflare serves the React app as static files, and three small API routes build the opening position and resolve each round. Nothing is stored on the server yet, and that gap is deliberate: the exercise at the end shows why it matters, and Chapter 1 fixes it.

The game has moved on to later chapters. The `/api/games` and `/api/resolve` routes described here were removed in Chapter 1, when each match moved into a Durable Object, so this guide records how Chapter 0 worked and what its design allowed. The static assets setup, the configuration and the Worker practices below still apply to the current code, and **Under the hood** still shows each request in the Signal log.

## What runs where

```
Browser
  |
  |  GET /, /assets/*.js, /assets/*.webp ...
  |------------------------------------------>  Workers Static Assets   (your Worker code never runs)
  |
  |  GET /api/map, POST /api/games, POST /api/resolve
  |------------------------------------------>  Worker: worker/index.ts
                                                  Hono router
                                                  zod validation
                                                  engine/ (the rules)
```

Static Assets answers every request for a file in the build. Only paths under `/api/` start the Worker. Asset requests are free and don't count towards Worker usage, which is why the page, the scripts and all the art cost nothing to serve.

Any other path, such as `/play/anything`, gets `index.html`. That's the single-page-application fallback, so a refresh never shows a 404 page.

## The configuration

Everything Cloudflare needs to know is in [`wrangler.jsonc`](../wrangler.jsonc).

| Setting | What it does |
|---|---|
| `main` | The Worker entry point, `worker/index.ts`. |
| `compatibility_date` | Pins the runtime's behaviour to a date. Bump it on purpose, after reading what changed. |
| `compatibility_flags: ["nodejs_compat"]` | Lets the Worker use Node.js built-in modules. Chapter 0 barely needs it, but later chapters will. |
| `assets.not_found_handling: "single-page-application"` | Unknown paths get `index.html` instead of a 404. |
| `assets.run_worker_first: ["/api/*"]` | Requests under `/api/` go to the Worker even if a file with that name exists. Everything else is tried as a static file first. |
| `observability.enabled` | Keeps the Worker's logs in Workers Logs so you can search them in the dashboard. |
| `routes` with `custom_domain: true` | Serves the Worker on `dominionoftheedge.dev` and `www.dominionoftheedge.dev`. Cloudflare creates the DNS records and certificates. |

In this chapter the custom domains were written into `wrangler.jsonc`, which ties the file to one account. From Chapter 2 on, the domains and the account ID live in a gitignored `.env` file instead, so anyone can deploy the same repo to their own account. The README explains how in [Deploy your own copy](../README.md#deploy-your-own-copy).

There's no `assets.directory` setting. The [Cloudflare Vite plugin](https://developers.cloudflare.com/workers/vite-plugin/) fills it in at build time: `vite build` writes the browser files to `dist/client/` and a finished config to `dist/dominion_of_the_edge/wrangler.json`, and `wrangler deploy` picks that config up through `.wrangler/deploy/config.json`.

## The Worker

[`worker/index.ts`](../worker/index.ts) is a [Hono](https://hono.dev/docs/getting-started/cloudflare-workers) app mounted at `/api`. A few things in it are worth copying into any Worker you write:

- A 64 KB `bodyLimit` on every route. A Worker should never read an unbounded request body into memory.
- Every body is parsed with a [zod](https://zod.dev) schema from [`worker/schemas.ts`](../worker/schemas.ts) before the engine sees it. Anything arriving over the network is untrusted.
- Errors always come back as JSON with a sensible status: 400 for a bad body or an impossible game state, 404 for an unknown route, 413 for a body that's too big, and 500 for anything unexpected.
- Logs are single-line JSON (`{"event":"round_resolved","round":3,...}`), so you can filter them by field in Workers Logs.

The rules live in [`engine/`](../engine), plain TypeScript with no Cloudflare or browser code in it. The browser imports the same engine to highlight legal moves, and the Worker imports it to decide what actually happened, so the preview and the result can't disagree. `npm test` runs the 35 rule tests in [`engine/test/adjudicate.test.ts`](../engine/test/adjudicate.test.ts).

## Things that surprise people

### The engine always takes 0 ms in production

The Signal log times each step. Deployed to Cloudflare, the engine step reads 0 ms every time. Workers only advance the clock after I/O, as a defence against Spectre-style timing attacks, so pure computation can't be timed from inside the Worker. Locally the clock runs normally and you'll see small real numbers. The [Performance and timers](https://developers.cloudflare.com/workers/runtime-apis/performance/) page explains the details.

### `request.cf` exists locally too

The Signal log shows the data centre that ran each request, read from `request.cf.colo`. In `npm run dev` you'll still see a three-letter data centre code. Wrangler simulates `request.cf` from the data centre nearest to you, so the field is never empty in development, but the request didn't really run there.

### Keep request data out of module scope

One Worker instance handles many requests at the same time. Anything stored in a module-level variable is shared between them, so one player's data could end up in another player's response. [`worker/trace.ts`](../worker/trace.ts) creates a new `Tracer` for every request and passes it through Hono's context for exactly this reason.

## Exercise: the cheat Chapter 0 allowed

In Chapter 0 the browser sent the whole game state with every request, and the Worker believed it. The commands below show what that allowed, with the output they produced against Chapter 0's Worker. Those routes are gone from the current code, so they're a record rather than something to run. [Chapter 1's exercise](01-online-matches.md#exercise-try-the-chapter-0-cheat-again) tries the same cheat against the current game, and it fails.

Create a two-player game:

```sh
curl -s -X POST localhost:5173/api/games \
  -H 'content-type: application/json' \
  -d '{"factions":["solar","ultraviolet"]}' > game.json
```

Each side holds 3 of the 21 supply worlds. Now edit the state so Solar owns every world, and resolve a round with no orders at all:

```sh
jq '{state: (.state | .owners |= with_entries(.value = "solar")), submissions: {}}' game.json \
  | curl -s -X POST localhost:5173/api/resolve -H 'content-type: application/json' --data @- \
  | jq '{status: .state.status, winners: .state.winners}'
```

```json
{
  "status": "finished",
  "winners": [
    "solar"
  ]
}
```

Solar wins in round 1. Ultraviolet's fleets take back the three worlds they're sitting on, which still leaves Solar holding 18, well over the 11 needed to win.

The Worker wasn't defenceless. Validation rejected states that were malformed or impossible:

```sh
jq '{state: (.state | .fleets[0].at = "andromeda"), submissions: {}}' game.json \
  | curl -s -X POST localhost:5173/api/resolve -H 'content-type: application/json' --data @-
```

```json
{"error":"Invalid game state: fleet solar-1 is at unknown system andromeda"}
```

zod catches the wrong shape, such as an unknown faction, and [`engine/validate.ts`](../engine/validate.ts) catches states that can't exist, such as two fleets in one system or a fleet in a system that isn't on the map. Both checks are still in the code. Neither can catch a state that's believable but false. Only a server that remembers the real game can do that, and in Chapter 1 that server is a Durable Object.

## Deploy your own copy

Follow [Deploy your own copy](../README.md#deploy-your-own-copy) in the README.

To see the logs, open your Worker in the Cloudflare dashboard and go to **Observability**, or stream them in your terminal with `npx wrangler tail`.

## Next

[Chapter 1: Online matches](01-online-matches.md) moves each match into a Durable Object and connects players over WebSockets, so the server owns the game and everyone can play from their own device. Its exercise tries this same cheat again.
