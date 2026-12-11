# Chapter 1: Online matches

In Chapter 0 the browser kept the game and sent all of it to the Worker every round, so any player could rewrite it. In this chapter every match gets its own Durable Object. Browsers send only their own orders over a WebSocket, the object checks them against the one real copy of the game, and when every commander has sealed their orders it resolves the round and tells everyone at the same moment.

Play it at [dominionoftheedge.dev](https://dominionoftheedge.dev), or run it locally with `npm run dev`. Create an online match, then open the join link in a private window or on your phone and take the other seat. Pass and play and sandbox still work, and those matches live in a Durable Object too.

While you play, press **Expand** on the Signal log. The view that opens shows, for each request or WebSocket message, the services it went through, each step with its timing, the code that handled it and what was sent.

## What runs where

```
Browser                                  Cloudflare

GET /, /assets/* ...................>    Static Assets (the Worker doesn't run)

POST /api/matches ..................>    Worker --create()--> Match Durable Object "K7QX2M"
GET  /api/matches/K7QX2M ...........>    Worker --lobby()---> the same object
POST /api/matches/K7QX2M/join ......>    Worker --join()----> the same object

GET  /api/matches/K7QX2M/socket ....>    Worker --fetch()---> the same object accepts the WebSocket
<========= lock, unlock / view, resolved, error =========>   the Worker is no longer involved
```

The Worker in [`worker/index.ts`](../worker/index.ts) still validates every request, but it stores nothing. Each match lives in an instance of the `Match` class in [`worker/match.ts`](../worker/match.ts). The rules for seats, sealed orders and views are plain functions in [`worker/match-logic.ts`](../worker/match-logic.ts), and the round itself is resolved by the same `engine/` code Chapter 0 used.

## The configuration

Two entries in [`wrangler.jsonc`](../wrangler.jsonc) add the Durable Object:

```jsonc
"durable_objects": {
  "bindings": [{ "name": "MATCH", "class_name": "Match" }]
},
"migrations": [{ "tag": "v1", "new_sqlite_classes": ["Match"] }],
```

The binding gives the Worker `env.MATCH`, a namespace it can ask for any match by name. The migration tells Cloudflare that `Match` is a new class and that its storage is SQLite-backed, which is what every new Durable Object class should use. The Worker also has to export the class, which is the `export { Match } from "./match"` line near the top of `worker/index.ts`. After changing bindings, `npm run cf-typegen` regenerates `worker-configuration.d.ts` so `env.MATCH` is typed as `DurableObjectNamespace<Match>`.

## One object per match

Creating a match picks a six-character code and calls `env.MATCH.getByName(code)`. Every call with the same name, from anywhere in the world, reaches the same single instance, so there is exactly one copy of each match. The codes use 32 characters (no 0, O, 1 or I) and there are about a billion of them. If a code is already in use, the object answers with a 409 and the Worker tries another.

The Worker talks to the object with [RPC](https://developers.cloudflare.com/workers/runtime-apis/rpc/): `create()`, `lobby()` and `join()` are ordinary async methods on the class, and the Worker calls them on the stub as if they were local. There's no URL routing or JSON parsing inside the object for those calls.

The whole match is one record, saved with `ctx.storage.put("match", record)`. The object loads it once, in its constructor, inside `ctx.blockConcurrencyWhile()` so nothing else can run until the read finishes. Every change follows the same order: build the new record, save it, then replace the copy in memory and tell the players. Saving first means a crash can never show players a round that wasn't stored.

A Durable Object is created in a data centre close to where it's first requested, and it doesn't move after that. A match created in London lives near London, and a player in Sydney pays the round trip to London on every message. For a game where each player sends a few messages per round, that's fine.

## Seat tokens

Creating a match or joining one returns a seat token: 32 random bytes, encoded as base64url. The object stores only a SHA-256 hash of it, so reading the match's storage isn't enough to take someone's seat. The browser keeps the token in `localStorage` under `doe:seat:CODE`, which is why a reload, or a dropped connection, reconnects you to the same seat.

In an online match each commander has their own token. In pass and play and sandbox there's one token that controls every faction, because one device is giving all the orders.

The token travels in the WebSocket URL (`/socket?token=...`) because browsers can't set headers on a WebSocket request. A query string can end up in logs, so treat it the way you'd treat a session cookie.

## WebSockets that can hibernate

The socket route in the Worker checks that the request is a WebSocket upgrade and has a token, then passes the request to the object's `fetch()`. The object hashes the token, finds which factions it controls, and accepts the socket:

```ts
this.ctx.acceptWebSocket(server, you);
server.serializeAttachment({ you });
```

`ctx.acceptWebSocket()`, rather than `server.accept()`, is the [Hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/). While nobody is sending orders, Cloudflare can remove the object from memory and the sockets stay open. A hibernated object isn't billed for duration, so a match waiting a day for a slow commander costs almost nothing. When the next message arrives, the runtime runs the constructor again and calls `webSocketMessage()`. The attachment, up to 16,384 bytes per socket, survives hibernation, so the object still knows who is on each socket.

Every message is checked with zod (`clientMessageSchema` in [`worker/schemas.ts`](../worker/schemas.ts)) before the rules see it. The protocol is small:

| From | Message | What it does |
|---|---|---|
| Browser | `{"type":"lock","submissions":{"solar":[...]}}` | Seals orders for factions this seat controls. When the last commander seals, the round resolves. |
| Browser | `{"type":"unlock","faction":"solar"}` | Deletes that faction's sealed orders, so the round waits for them again. |
| Object | `{"type":"view","reason":"welcome",...}` | The current match. Also sent with reason `joined`, `presence`, `locked` or `unlocked` when anything changes. |
| Object | `{"type":"resolved",...}` | The new round, plus the previous state and the report so the browser can replay the moves. |
| Object | `{"type":"error","message":"..."}` | Sent only to the socket whose message was refused. |

When something changes, the object sends each socket its own view, built by `viewFor()`. A view includes your own sealed orders and the fact that other commanders have sealed theirs, but never their orders.

## Things that surprise people

### After the upgrade, the Worker isn't involved

Once the object accepts the socket, messages go straight between the browser and the object. The Worker ran once, for the upgrade, and won't run again until you reconnect. In the expanded Signal log, the route for `WS lock` shows the Worker as not used.

### Two players, one seat

If two people take the same seat at the same moment, both requests reach the same object. A Durable Object runs one piece of JavaScript at a time, but an `await` can let another event run in the middle. Awaiting Durable Object storage keeps other events out until the write finishes. Awaiting anything else, such as `fetch()` or `crypto.subtle.digest()`, can let them in.

If `join()` read the match, then awaited the hash of the new token, then claimed the seat, a second `join()` could run during that await, see the seat as free, and both players would get it. So `join()` hashes first, then reads, checks and saves with no other await in between. The [rules of Durable Objects](https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/) page has more examples.

### The constructor runs more often than you'd think

With hibernation, the constructor runs every time the object wakes up, which can be every message in a slow game. Keep it to the one storage read it needs.

### The engine still reads 0 ms

The Chapter 0 timer rule still applies. The engine's step reads 0 ms once deployed, because Workers only advance the clock after I/O. Calls from the Worker to the Durable Object are I/O, so those show real numbers.

### Testing a Durable Object

[`@cloudflare/vitest-pool-workers`](https://developers.cloudflare.com/workers/testing/vitest-integration/) runs tests inside workerd, but it supports Vitest 4 and this project uses Vitest 5. So the rules live in `worker/match-logic.ts`, which has no Cloudflare APIs and is tested in Node (`worker/test/match-logic.test.ts`). The object itself is checked end to end by [`scripts/smoke-match.mjs`](../scripts/smoke-match.mjs), which creates a match, joins it, connects two sockets, seals orders, resolves a round and reconnects:

```sh
node scripts/smoke-match.mjs http://localhost:5173
```

## Exercise: try the Chapter 0 cheat again

The Chapter 0 exercise won by editing the game state before sending it. Try the same thing against this chapter. Start the dev server with `npm run dev`, and you'll need [`jq`](https://jqlang.org). [`scripts/ws.mjs`](../scripts/ws.mjs) sends messages over a match's WebSocket and prints a one-line summary of each reply, using the WebSocket client built into Node.js.

Create an online match as Solar:

```sh
curl -s -X POST localhost:5173/api/matches \
  -H 'content-type: application/json' \
  -d '{"mode":"online","factions":["solar","ultraviolet"],"creatorFaction":"solar"}' > match.json
CODE=$(jq -r .code match.json); TOKEN=$(jq -r .token match.json)
```

The route that accepted a whole game state is gone:

```sh
curl -s -X POST localhost:5173/api/resolve -H 'content-type: application/json' -d '{}'
```

```json
{"error":"No API route for POST /api/resolve"}
```

The lobby is public, but it lists seats, not tokens:

```sh
curl -s localhost:5173/api/matches/$CODE | jq -c .lobby.seats
```

```json
[{"faction":"solar","commander":"Director Vale","claimed":true,"signedIn":false},{"faction":"ultraviolet","commander":"The Broker","claimed":false,"signedIn":false}]
```

Take the Ultraviolet seat, then try to take it a second time:

```sh
curl -s -X POST localhost:5173/api/matches/$CODE/join -H 'content-type: application/json' \
  -d '{"faction":"ultraviolet","commander":"Rival"}' | jq -c 'keys'
curl -s -X POST localhost:5173/api/matches/$CODE/join -H 'content-type: application/json' \
  -d '{"faction":"ultraviolet","commander":"Thief"}'
```

```json
["token","trace"]
{"error":"Someone already took that seat"}
```

Now connect as Solar and try three cheats. First, seal orders for Ultraviolet:

```sh
node scripts/ws.mjs http://localhost:5173 $CODE $TOKEN \
  '{"type":"lock","submissions":{"ultraviolet":[{"type":"hold","fleet":"ultraviolet-4"}]}}'
```

```json
{"type":"view","reason":"welcome","round":1,"sealed":[],"yourOrders":{}}
{"type":"error","message":"You don't command the ultraviolet fleets"}
```

Second, hide an order for an Ultraviolet fleet among Solar's own:

```sh
node scripts/ws.mjs http://localhost:5173 $CODE $TOKEN \
  '{"type":"lock","submissions":{"solar":[{"type":"move","fleet":"ultraviolet-4","to":"nocturne"},{"type":"move","fleet":"solar-1","to":"kestrel"}]}}'
```

```json
{"type":"view","reason":"welcome","round":1,"sealed":[],"yourOrders":{}}
{"type":"view","reason":"locked","round":1,"sealed":["solar"],"yourOrders":{"solar":[{"type":"move","fleet":"solar-1","to":"kestrel"}]}}
```

The orders were sealed, but `lockOrders()` dropped the one for a fleet Solar doesn't own. Third, send a game state, the way Chapter 0 allowed:

```sh
node scripts/ws.mjs http://localhost:5173 $CODE $TOKEN '{"type":"resolve","state":{"owners":{}}}'
```

```json
{"type":"view","reason":"welcome","round":1,"sealed":["solar"],"yourOrders":{"solar":[{"type":"move","fleet":"solar-1","to":"kestrel"}]}}
{"type":"error","message":"That message isn't one the match understands"}
```

The welcome view in that last run still shows Solar's sealed order from the run before. It was saved in the match's storage, so it survived the disconnect. The only things a player can send are their own orders, and the only copy of the game is the one in the Durable Object.

## Deploy your own copy

Follow [Deploy your own copy](../README.md#deploy-your-own-copy) in the README. The first deploy after this chapter applies the `v1` migration and creates the `Match` class. If you later rename or delete a Durable Object class, add a new migration with a new tag, because Cloudflare applies each tag once, in order.

Every match logs structured JSON (`match_created`, `seat_joined`, `round_resolved`), so you can find a match by its code in Workers Logs.

## Next

[Chapter 2: Players and data](02-players-and-data.md) adds accounts and match history in D1, maps in Workers KV, and Turnstile on sign-up.
