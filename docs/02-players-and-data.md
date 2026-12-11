# Chapter 2: Players and data

Chapter 1 made a match impossible to cheat, but nothing about it outlived the match. Commanders had no name beyond the one they typed into the lobby, results disappeared when the last round resolved, and the map was compiled into the Worker, so changing a single system meant a deploy. This chapter adds players with callsigns, stored in D1 along with every finished online match. The map and a leaderboard move into Workers KV, and Turnstile guards sign-up so a script can't fill the leaderboard with made-up commanders.

Play it at [dominionoftheedge.dev](https://dominionoftheedge.dev), or run it locally with `npm run dev`. Sign up on the title screen, play an online match to the end, then open **Leaderboard**. Guests can still do everything they could in Chapter 1, and their matches just aren't recorded. In the expanded Signal log, the `resolved` message for the final round lists D1 and KV in its route. Every earlier round shows them as not used.

## What runs where

```
Browser                                Cloudflare

GET    /api/me ...................>    Worker --> D1: whose session cookie is this?
POST   /api/players ..............>    Worker --> Turnstile siteverify --> D1: new player and session
DELETE /api/session ..............>    Worker --> D1: delete the session
GET    /api/map ..................>    Worker --> KV map:the-rim (or the copy bundled into the Worker)
POST   /api/matches ..............>    Worker --> D1 (session) --> KV (map) --> Match Durable Object
GET    /api/leaderboard ..........>    Worker --> KV leaderboard (D1 only if KV has none)
GET    /api/me/matches ...........>    Worker --> D1: your last 20 matches

When the last round of an online match resolves, inside its Durable Object:
    storage (save the round) --> D1 (record the result) --> KV (publish the leaderboard) --> every player
```

The new code is in four files. [`worker/players.ts`](../worker/players.ts) has callsigns, sessions and the Turnstile check, [`worker/history.ts`](../worker/history.ts) records results and publishes the leaderboard, [`worker/maps.ts`](../worker/maps.ts) reads maps from KV, and every SQL statement the game runs is in [`worker/sql.ts`](../worker/sql.ts). The tables are created by [`migrations/0001_players_and_history.sql`](../migrations/0001_players_and_history.sql).

## The configuration

Three entries in [`wrangler.jsonc`](../wrangler.jsonc) add the new services:

```jsonc
"d1_databases": [{ "binding": "DB", "database_name": "dominion-of-the-edge", "migrations_dir": "migrations" }],
"kv_namespaces": [{ "binding": "CONTENT" }],
"secrets": { "required": ["TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"] },
```

Neither binding has an ID. With [automatic provisioning](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning), `wrangler deploy` finds or creates the database and the namespace in whichever account you deploy to, so the same file works for anyone who clones the repo. Locally, `npm run dev` creates them under `.wrangler/state` and keeps them between runs.

`secrets.required` lists values that must be set on the Worker as secrets, never in this file. Wrangler refuses to deploy if either is missing, and `npm run cf-typegen` types them on `env`. The site key isn't really secret, because the browser needs it, but it belongs to whoever deploys the game, so it's set the same way. For local development, [`.dev.vars.example`](../.dev.vars.example) holds Cloudflare's test keys; copy it to `.dev.vars`.

D1 tables come from migrations, not from the Worker. `npm run db:migrate:local` applies them to the local database and `npm run db:migrate` to the deployed one. Wrangler records each file it has applied in a `d1_migrations` table, so each runs once.

## Players without passwords

A player is a row in `players`: an ID, the callsign as typed, a lower-cased copy, and when it was created. Callsigns are 3 to 20 letters, digits, spaces, dashes or underscores, starting and ending with a letter or digit. The lower-cased copy has a `UNIQUE` constraint, so `Nova` and `NOVA` can't both exist. The Worker doesn't check for a free name before inserting. It inserts and lets the constraint refuse a duplicate, which also settles two people racing for the same name at the same moment.

There are no passwords. Signing up creates a player and a session in one [D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch), which runs as a single transaction. The session token goes back to the browser in a cookie called `doe_session`:

- `HttpOnly`, so scripts on the page can't read it.
- `Secure`, so it's only sent over HTTPS. Chrome, Firefox and curl make an exception for `http://localhost`, so local development works without HTTPS.
- `SameSite=Lax`, so another site can't make your browser send it with a POST.
- A one-year `Max-Age`.

As with Chapter 1's seat tokens, D1 stores only a SHA-256 hash of the token. Every request that cares who you are looks the hash up with one indexed query (`playerBySession` in `worker/sql.ts`). Signing out deletes the row, which ends the session even if someone kept a copy of the cookie.

The cookie is the only credential, so a callsign belongs to the browser that created it. Clear your cookies or sign out, and nobody can sign in as that callsign again. The sign-up form and the sign-out button both say so. A real game would add a way back in, and Chapter 5 puts [Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) in front of the admin area.

## Turnstile

[Turnstile](https://developers.cloudflare.com/turnstile/) has two halves. In the browser, [`src/turnstile.ts`](../src/turnstile.ts) loads Cloudflare's script and renders the widget into the sign-up form with the action `signup`. The widget decides whether the visitor is a person, usually without a puzzle, and hands the page a token. The page sends that token with the callsign.

The widget proves nothing on its own, because anyone can send any string as a token. The proof is the second half: `verifyTurnstile()` in `worker/players.ts` sends the token and the secret key to the [siteverify API](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) and creates the player only if Turnstile says the token is real. Tokens are valid for five minutes and can be redeemed once, so the form resets the widget after any failed attempt. For real tokens the Worker also checks that the token was issued for the `signup` action on the hostname the request came to, so a token from another site's form can't be reused here.

If siteverify can't be reached within 10 seconds, sign-up fails with a 503 asking the player to try again. It never lets a sign-up through unchecked.

Only sign-up uses Turnstile. Creating and joining matches stays open to guests, as it was in Chapter 1.

## Recording a finished match

Only the match's Durable Object knows, exactly once, that a match has ended, so it writes the result. When the last round of an online match resolves, the object:

1. Saves the finished round to its own storage, as it does for every round.
2. Runs one D1 batch: a row in `matches` and a row in `match_players` for each signed-in commander, with their faction, result and worlds held.
3. Runs the leaderboard query and writes the result to the KV key `leaderboard`.
4. Saves `recorded: true` in its storage.
5. Sends every player the result.

D1 isn't the object's storage, so steps 1 and 2 can't happen in one transaction. If the D1 write fails, the match is still finished and saved, `recorded` stays false, and the object tries again the next time anyone connects. A retry might repeat a write that did go through, so both inserts end with `ON CONFLICT DO NOTHING` and a second attempt changes nothing. (`INSERT OR IGNORE` would also skip the duplicate, but it silently drops rows that break a `CHECK` constraint as well.)

Guests aren't recorded, and a match where nobody was signed in writes nothing at all. A signed-in player can hold only one seat in a match, so nobody can play both sides to collect wins.

Your match history (`GET /api/me/matches`) is read straight from D1: one query that finds your last 20 matches and, for each, the other signed-in commanders.

## The leaderboard in KV

The leaderboard is a `GROUP BY` over every recorded result. It's read every time someone opens the leaderboard and changes only when a match ends, which is the pattern [Workers KV](https://developers.cloudflare.com/kv/) is built for. So the Durable Object runs the query once per finished match and publishes the result, and `GET /api/leaderboard` reads the published copy:

```ts
c.env.CONTENT.get<Leaderboard>(LEADERBOARD_KEY, { type: "json", cacheTtl: 60 })
```

`cacheTtl` lets the data centre that served the read keep its copy for 60 seconds, so most reads never leave it. If KV has nothing yet (a new account, or local dev before the first match ends), the Worker runs the query against D1 instead. The response says which one answered (`"source":"kv"` or `"d1"`), and so does the leaderboard window.

## Maps in KV

The map is the JSON in [`maps/the-rim.json`](../maps/the-rim.json). `npm run maps:publish` checks it and writes it to the KV key `map:the-rim`, and from then on every new match uses the published copy. No deploy is needed. The Worker checks a published map with `parseMap()` exactly as it would check any other input, and if the map is missing or fails the check, it uses the copy bundled into the Worker at deploy time. The Signal log says which one it used.

A match keeps its own copy of the map, saved in its Durable Object when it's created and sent to each player in the welcome message. Publishing a new map changes new matches, never one that's already being played.

## Things that surprise people

### KV is eventually consistent

[KV changes](https://developers.cloudflare.com/kv/concepts/how-kv-works/#consistency) are usually visible straight away in the data centre that made them, but other locations can take 60 seconds or more, and a location that recently read the old value holds on to it longer. A player who finishes a match in London and refreshes the leaderboard from Sydney may see the old one for a minute. For a leaderboard that's fine. For anything where every reader must see the latest write, use D1 or a Durable Object.

### Turnstile's test keys skip the checks you most want to test

Locally the game uses Cloudflare's [test keys](https://developers.cloudflare.com/turnstile/troubleshooting/testing/): the site key always passes, and the widget hands out the dummy token `XXXX.DUMMY.TOKEN.XXXX`. A successful check with the test secret always reports the hostname `example.com` and no action, so the Worker skips the action and hostname checks when siteverify marks the result as coming from a test key. Those checks only run against real keys, which is why the exercise below finishes on a deployed copy. Cloudflare's always-fails test secret, `2x0000000000000000000000000000000AA`, lets you try a refusal locally.

### Automated browsers can't load Turnstile

Automated browsers such as Playwright look like bots to Turnstile, and the test site key still loads Cloudflare's script. To test the sign-up form in one, replace that script with a stub that hands out the dummy token. That exercises the form and the Worker without depending on the widget.

### No IDs in the config, but resources are real

Automatic provisioning creates real resources the first time you deploy. The D1 database is found again by its `database_name` on later deploys. The KV namespace has no name in the config, so later deploys keep using it because it's bound to the deployed Worker. Delete the Worker and deploy again, and you get a new, empty namespace. The game survives that: the map falls back to the bundled copy and the leaderboard to D1, until you run `npm run maps:publish` and the next match ends.

### A map has to have room for all four factions

`parseMap()` requires home worlds and exactly one capital for every faction in the game, even in a match with two players, and that every system can be reached by some lane. A map drawn for two factions is refused, and the Worker falls back to the bundled one.

### Testing D1 without workerd

D1 is SQLite, so [`tools/test/sql.test.ts`](../tools/test/sql.test.ts) applies the migrations and runs every statement in `worker/sql.ts` against `node:sqlite`, which is built into Node.js 22.13 and later. [`worker/test/players-and-history.test.ts`](../worker/test/players-and-history.test.ts) covers callsigns and results. The real bindings are checked end to end by [`scripts/smoke-players.mjs`](../scripts/smoke-players.mjs), which signs up, signs in, records a match, reads the leaderboard and signs out:

```sh
node scripts/smoke-players.mjs http://localhost:5173
```

## Exercise: follow your data

Sign up from a script, play a short match, and find what it left in D1 and KV. Start the dev server with `npm run dev`, then work in a second terminal. You'll need [`jq`](https://jqlang.org).

### Sign up without a browser

Locally the secret key is Cloudflare's always-pass test key, so the dummy token works. `-c jar.txt` saves the cookie and `-b jar.txt` sends it back:

```sh
curl -s -c jar.txt -X POST localhost:5173/api/players -H 'content-type: application/json' \
  -d '{"callsign":"Curl Pilot","turnstile":"XXXX.DUMMY.TOKEN.XXXX"}' | jq -c .player
curl -s -b jar.txt localhost:5173/api/me | jq -c .player
```

```json
{"id":"c0094718-46e7-4ae7-bbca-21d4891eba38","callsign":"Curl Pilot"}
{"id":"c0094718-46e7-4ae7-bbca-21d4891eba38","callsign":"Curl Pilot"}
```

Try the same callsign in capitals, then a callsign the rules don't allow:

```sh
curl -s -X POST localhost:5173/api/players -H 'content-type: application/json' \
  -d '{"callsign":"CURL PILOT","turnstile":"XXXX.DUMMY.TOKEN.XXXX"}'
curl -s -X POST localhost:5173/api/players -H 'content-type: application/json' \
  -d '{"callsign":"<script>","turnstile":"XXXX.DUMMY.TOKEN.XXXX"}'
```

```json
{"error":"The callsign CURL PILOT is taken"}
{"error":"Use letters, digits, spaces, dashes and underscores, starting and ending with a letter or digit"}
```

### Look inside D1

`wrangler d1 execute` runs SQL against the same local database the dev server uses:

```sh
npx wrangler d1 execute DB --local --json \
  --command "SELECT callsign, callsign_key FROM players WHERE callsign = 'Curl Pilot'" | jq -c '.[0].results'
npx wrangler d1 execute DB --local --json \
  --command "SELECT s.token_hash FROM sessions s JOIN players p ON p.id = s.player_id WHERE p.callsign = 'Curl Pilot'" | jq -c '.[0].results'
```

```json
[{"callsign":"Curl Pilot","callsign_key":"curl pilot"}]
[{"token_hash":"e015caece6ebef88bcf90e40aafddc077a59bd57c6914b0514d971b3c3249c2c"}]
```

The session row holds a hash, not the token. Hash the cookie yourself and compare (on Linux, use `sha256sum` instead of `shasum -a 256`):

```sh
awk '$6 == "doe_session" { printf "%s", $7 }' jar.txt | shasum -a 256
```

```
e015caece6ebef88bcf90e40aafddc077a59bd57c6914b0514d971b3c3249c2c  -
```

### Play a two-round match

Create an online match with the cookie, so Solar's seat is yours, and give Ultraviolet to a guest. `maxRounds` can go as low as 2:

```sh
curl -s -b jar.txt -X POST localhost:5173/api/matches -H 'content-type: application/json' \
  -d '{"mode":"online","factions":["solar","ultraviolet"],"creatorFaction":"solar","maxRounds":2}' > match.json
CODE=$(jq -r .code match.json); TOKEN=$(jq -r .token match.json)
RIVAL=$(curl -s -X POST localhost:5173/api/matches/$CODE/join -H 'content-type: application/json' \
  -d '{"faction":"ultraviolet","commander":"Rival"}' | jq -r .token)
curl -s localhost:5173/api/matches/$CODE | jq -c '[.lobby.seats[] | {faction, commander, signedIn}]'
```

```json
[{"faction":"solar","commander":"Curl Pilot","signedIn":true},{"faction":"ultraviolet","commander":"Rival","signedIn":false}]
```

Seal empty orders for both sides twice. Every fleet holds, and after round 2 the match ends in a draw:

```sh
for round in 1 2; do
  node scripts/ws.mjs http://localhost:5173 $CODE $TOKEN '{"type":"lock","submissions":{"solar":[]}}' > /dev/null
  node scripts/ws.mjs http://localhost:5173 $CODE $RIVAL '{"type":"lock","submissions":{"ultraviolet":[]}}'
done
```

```json
{"type":"view","reason":"welcome","round":1,"sealed":["solar"],"yourOrders":{}}
{"type":"resolved","round":2,"sealed":[],"yourOrders":{}}
{"type":"view","reason":"welcome","round":2,"sealed":["solar"],"yourOrders":{}}
{"type":"resolved","round":2,"sealed":[],"yourOrders":{},"status":"finished","winners":["solar","ultraviolet"]}
```

By the time that last line arrived, the Durable Object had already written to D1 and KV. Only the signed-in seat was recorded:

```sh
npx wrangler d1 execute DB --local --json --command "SELECT p.callsign, mp.faction, mp.result, mp.worlds
  FROM match_players mp JOIN players p ON p.id = mp.player_id WHERE mp.match_code = '$CODE'" | jq -c '.[0].results'
npx wrangler kv key get leaderboard --binding CONTENT --local | jq -c '.rows[] | select(.callsign == "Curl Pilot")'
curl -s -b jar.txt localhost:5173/api/me/matches | jq -c '.matches[0] | {code, faction, result, rounds}'
```

```json
[{"callsign":"Curl Pilot","faction":"solar","result":"draw","worlds":3}]
{"callsign":"Curl Pilot","games":1,"wins":0,"draws":1}
{"code":"WVRBC4","faction":"solar","result":"draw","rounds":2}
```

Delete the published leaderboard and the Worker falls back to D1. The next match to finish publishes it again:

```sh
npx wrangler kv key delete leaderboard --binding CONTENT --local
curl -s localhost:5173/api/leaderboard | jq -c '{source, steps: [.trace.steps[].label]}'
```

```json
{"source":"d1","steps":["GET /api/leaderboard","Read leaderboard","Ran the leaderboard query"]}
```

### Change the map without a deploy

Rename the map and its first system, publish the copy straight to KV, and ask for the map:

```sh
jq '.name = "The Rim, Night Shift" | (.systems[] | select(.id == "helios") | .name) = "Helios Dawn"' \
  maps/the-rim.json > my-map.json
npx wrangler kv key put map:the-rim --path my-map.json --binding CONTENT --local
curl -s localhost:5173/api/map | jq -c '{name: .map.name, first: .map.systems[0].name}'
```

```json
{"name":"The Rim, Night Shift","first":"Helios Dawn"}
```

Start a new match in the browser and Helios Prime is now Helios Dawn. Match `$CODE` from the last section still has the old names, because it kept its own copy. Now publish a map with a lane to a system that doesn't exist:

```sh
jq '.lanes += [["helios", "nowhere"]]' maps/the-rim.json > broken-map.json
npx wrangler kv key put map:the-rim --path broken-map.json --binding CONTENT --local
curl -s localhost:5173/api/map | jq -c '{name: .map.name, steps: [.trace.steps[] | .label + ": " + (.detail // "")]}'
```

```json
{"name":"The Rim","steps":["GET /api/map: routed by Hono","Read map:the-rim: found the published map","The published map failed validation: Invalid map: lane helios-nowhere uses an unknown system","Used the map bundled into the Worker: maps/the-rim.json at deploy time","Sending The Rim: 33 systems, 66 hyperlanes"]}
```

`npm run maps:publish` runs the same check before it uploads, so it would have refused that file. Writing to KV directly skips the check, and the Worker catches the problem anyway. Put the real map back with `npm run maps:publish:local`.

### Sign out, then try the old cookie

```sh
cp jar.txt old-jar.txt
curl -s -b jar.txt -c jar.txt -X DELETE localhost:5173/api/session > /dev/null
curl -s -b old-jar.txt localhost:5173/api/me | jq -c .player
```

```json
null
```

The copy of the cookie still holds the token, but the session row it pointed to is gone.

### Try the script against real keys

Everything so far used the test secret. A deployed copy has real keys, and the same sign-up is refused, because only the widget can produce a token that siteverify accepts:

```sh
curl -s -X POST https://dominionoftheedge.dev/api/players -H 'content-type: application/json' \
  -d '{"callsign":"Curl Pilot","turnstile":"XXXX.DUMMY.TOKEN.XXXX"}'
```

```json
{"error":"The Turnstile check failed (invalid-input-response)"}
```

Use your own deployment's address if you have one. Nothing is created, so you can run it as often as you like.

## Deploy your own copy

Follow [Deploy your own copy](../README.md#deploy-your-own-copy) in the README. This chapter adds three steps: create a Turnstile widget for your hostname and set its keys as secrets, run `npm run db:migrate` to create the tables in the deployed database, and after the deploy run `npm run maps:publish` so the map comes from KV. Until you publish, the game uses the bundled map, so nothing breaks if you forget.

Sign-ups and recorded matches log structured JSON (`player_signed_up`, `match_recorded`, `match_record_failed`), so you can follow them in Workers Logs.

## Next

[Chapter 3: Play by mail](README.md#chapters) gives each round a deadline, so one commander who never comes back can't stall a match. It adds Durable Object alarms, turn reports by email, Queues and replay files in R2.
