# Chapter 3: Play by mail

Chapter 2 gave commanders names and records, but every round still waited for every seat. One player who closed the tab and never came back stalled the match for good. Diplomacy was played by post for decades, with a deadline for each turn and a game master who resolved whatever orders had arrived. This chapter does the same. An online match can give each round a deadline, and a Durable Object alarm resolves the round when it passes. Signed-in commanders can get a turn report by email after every round and reply with their orders. Outgoing mail goes through a queue, every finished match is archived to R2 as a replay, and rate limits keep scripts from turning any of this against the people it emails.

Play it at [dominionoftheedge.dev](https://dominionoftheedge.dev), or run it locally with `npm run dev`. Sign up, open **Account** on the title screen and add your email address, then use the link in the email to confirm it. Create an online match with a round deadline and take the other seat in a private window. Seal orders in one window only and wait: when the deadline passes, the other window shows the round resolve, and the Signal log starts that resolution at **Alarm**. Reply to the turn report in your inbox with an order such as `Corona to Kestrel`, and the other window shows your seat sealed, with a route that starts at **Email Routing**.

## What runs where

```
Browser                                    Cloudflare

POST   /api/me/email .................>    Worker --> Rate limit --> Turnstile --> D1 (unconfirmed) --> Queue
POST   /api/email/confirm ............>    Worker --> D1: mark the address confirmed
POST   /api/email/unsubscribe ........>    Worker --> D1: delete the address
DELETE /api/me .......................>    Worker --> D1 (player, results, sessions, address) --> KV
GET    /api/matches/:code/replay .....>    Worker --> R2 replays/<CODE>.json

At a round's deadline, inside the match's Durable Object:
    alarm() --> engine --> storage (the round, the next alarm) --> Queue (turn reports) --> every player

In the same Worker's queue() handler, for each message:
    D1 (still confirmed?) --> Email Service send()

A reply to a turn report:
    Email Routing (orders@) --> Worker email() --> postal-mime --> Match Durable Object
        --> D1 (is this the seat's confirmed address?) --> seal the orders --> Queue (receipt)
```

Every changing request (POST and DELETE) passes the rate limit first.

The deadline logic is in [`worker/match-logic.ts`](../worker/match-logic.ts), and the alarm and emailed orders are in the Durable Object in [`worker/match.ts`](../worker/match.ts). Email has five small files: [`worker/addresses.ts`](../worker/addresses.ts) saves and confirms addresses, [`worker/reports.ts`](../worker/reports.ts) writes the emails, [`worker/mail.ts`](../worker/mail.ts) queues and sends them, [`worker/inbox.ts`](../worker/inbox.ts) receives replies, and [`worker/orders-text.ts`](../worker/orders-text.ts) reads orders out of them. Replays are in [`worker/archive.ts`](../worker/archive.ts), the rate limits in [`worker/limits.ts`](../worker/limits.ts), and the new table in [`migrations/0002_email.sql`](../migrations/0002_email.sql).

## The configuration

Alarms need no configuration. Everything else is in [`wrangler.jsonc`](../wrangler.jsonc):

```jsonc
"queues": {
  "producers": [{ "binding": "MAIL", "queue": "dominion-of-the-edge-mail" }],
  "consumers": [{ "queue": "dominion-of-the-edge-mail", "max_batch_size": 10, "max_batch_timeout": 5, "max_retries": 5 }]
},
"send_email": [{ "name": "EMAIL" }],
"r2_buckets": [{ "binding": "ARCHIVE" }],
"vars": { "EMAIL_DOMAIN": "" },
"ratelimits": [
  { "name": "API_LIMIT", "namespace_id": "3001", "simple": { "limit": 120, "period": 60 } },
  { "name": "MAIL_LIMIT", "namespace_id": "3002", "simple": { "limit": 20, "period": 60 } }
],
```

The same Worker is both the queue's producer and its consumer: the Durable Object puts messages on the queue through `env.MAIL`, and the Worker's `queue()` handler receives them in batches of up to ten. Like the D1 database and KV namespace in Chapter 2, the queue and the bucket are created by [automatic provisioning](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning) on the first deploy. The queue needs a fixed name so the consumer can find it. The bucket has none.

Incoming email needs no binding. A routing rule sends mail for an address to the Worker, and the runtime calls the `email()` handler that the Worker exports next to `fetch()` and `queue()`.

`EMAIL_DOMAIN` is empty in the repo. [`vite.config.ts`](../vite.config.ts) fills it from `DOE_EMAIL_DOMAIN` in `.env` and also sets Wrangler's top-level `addresses` field to `orders@<your domain>`, so `wrangler deploy` creates the Email Routing rule that sends that address to this Worker. With no domain set, the game hides every email feature and the rest works as it did in Chapter 2.

The rate limits in the repo are defaults. A deployment's real numbers go in `.env` as `DOE_RATE_LIMIT_API` and `DOE_RATE_LIMIT_MAIL`, which `vite.config.ts` applies to builds only, so they never appear in the repo and local test scripts don't trip them.

## Deadlines with alarms

Setting up an online match now offers a round deadline: none, 5 minutes, 1 day or 3 days. The API takes any whole number of minutes from 1 to 10,080 (a week). Local matches have no deadline, because everyone is at the same screen.

The clock starts when the last seat is taken and restarts after every resolution. `startRoundClock()` in `match-logic.ts` writes the time the round ends into the match record, and the Durable Object's `#save()` moves its [alarm](https://developers.cloudflare.com/durable-objects/api/alarms/) to that time in the same write:

```ts
const writes = [this.ctx.storage.put({ ...extra, [STORAGE_KEY]: match })];
if (at !== before) writes.push(at ? this.ctx.storage.setAlarm(at) : this.ctx.storage.deleteAlarm());
await Promise.all(writes);
```

Alarm changes follow the same rules as storage writes, and writes with no `await` between them are committed together. The record and the alarm can't disagree after a crash.

Each Durable Object has one alarm. When it goes off, Cloudflare starts the object, even if nobody has connected for days, and calls `alarm()`. That calls `resolveAtDeadline()`, which resolves the round with the orders that are sealed. Fleets whose commanders sent nothing hold. The result is saved, a new deadline is set, the turn reports are queued, and everyone connected gets the new round.

Alarms run at least once, and Cloudflare retries `alarm()` up to six times if it throws, so the handler has to be safe to run twice. `resolveAtDeadline()` returns nothing unless the current round's deadline has passed. A repeat finds the next round's deadline still in the future and does nothing, apart from making sure the alarm is set for it.

The countdown in the header is only a display. It counts down to the time in the match view, and the server decides when the round ends.

## Turn reports by email

Turn reports go to signed-in commanders in online matches with a deadline, and only to confirmed addresses. Guests don't get them, because a guest has no address. When the last seat is taken, everyone gets the round 1 report. After each resolution, they get the next one, and when the match ends, a final report.

A report says what happened last round, where each of your fleets can move, who holds how many worlds, and when orders are due, in UTC. The Durable Object writes it, because it has the board, and puts it on the queue. The plain-text and HTML versions are built from the same list of blocks in `reports.ts`, so they always say the same thing.

Each report has its own reply address: `orders+`, the match code, a dash and 32 random characters, at your domain. For example:

```
orders+dn84pj-zhzedeyxntey3rsp6dn55ehvasxefhvy@example.com
```

The random part is lower-case base32, because some mail servers change the case of an address. The match keeps only a hash of each one, for this round and the previous round, so a late reply can be answered instead of bounced. The report shows the address in its text as well as setting Reply-To, for mail apps that ignore Reply-To.

## Confirming an address

Adding an address in **Account** checks Turnstile with the action `email`, saves the address in D1 unconfirmed, and queues a confirmation email. Nothing else is ever sent to an address until the link in that email is used, so nobody can use the game to send mail to someone else.

Addresses have their own table, `emails`, one row per player. It holds the address, when it was confirmed, the hash of the confirmation token, when the last confirmation email went out, and the token for unsubscribe links. One statement saves the address and enforces a 10-minute wait between confirmation emails:

```sql
INSERT INTO emails (player_id, address, confirmed_at, confirm_hash, sent_at, unsubscribe_token)
VALUES (?1, ?2, NULL, ?3, ?4, ?5)
ON CONFLICT (player_id) DO UPDATE SET
  address = excluded.address, confirmed_at = NULL, confirm_hash = excluded.confirm_hash,
  sent_at = excluded.sent_at, unsubscribe_token = excluded.unsubscribe_token
WHERE emails.sent_at <= ?6
```

`?6` is the current time minus 10 minutes. If the last email went out after that, the `WHERE` stops the update, D1 reports zero rows changed, and the Worker answers 429. Two requests racing each other can't both get through, because the check and the write are one statement.

The link lasts 24 hours and works once: confirming clears the hash. It doesn't need a session, because the token is the proof, so you can open it on a phone that was never signed in. It opens a page with a **Confirm address** button instead of confirming straight away, because some mail apps and security scanners open every link in an email. The unsubscribe link in every other email works the same way.

## The mail queue

Nothing in the game sends email directly. The Durable Object, or the Worker answering a request, calls `queueMail()`, which puts the messages on the queue with one `sendBatch()` and returns. Resolving a round never waits for email, and an Email Service outage can't hold up a match.

The `queue()` handler, `deliverMail()` in `mail.ts`, gets up to ten messages at a time and handles each one on its own:

- It looks the player's address up in D1 when it sends, not when the message was queued. If the address was removed or the player deleted in the meantime, the message is acknowledged and nothing is sent.
- It sends with `env.EMAIL.send()`, from `reports@<your domain>`.
- If sending fails with an error that will never succeed, such as `E_RECIPIENT_SUPPRESSED`, the message is acknowledged and logged as dropped.
- Any other failure calls `msg.retry()` with a growing delay: 30 seconds, then 1, 2, 4 and 8 minutes. After `max_retries` (5) the queue gives up.

Every email except the confirmation carries a footer with the unsubscribe link and the privacy note, plus a `List-Unsubscribe` header with `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. Mail apps that support [RFC 8058](https://www.rfc-editor.org/rfc/rfc8058) show their own unsubscribe button, which POSTs to `/api/email/unsubscribe` with no cookies. Receipts set `In-Reply-To`, so they appear under the reply they answer.

## Orders by email

With [subaddressing](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/#subaddressing) turned on, mail to `orders+anything@your-domain` matches the routing rule for `orders@your-domain`, and the part after the `+` survives in `message.to`. The rule sends it to the Worker's `email()` handler, `receiveOrders()` in `inbox.ts`:

1. It reads the match code and token from `message.to`. An address that doesn't fit the pattern is rejected with `message.setReject()`.
2. Emails over 512 KB are rejected. Out-of-office and other automatic replies (an `Auto-Submitted` header other than `no`, or `Precedence: bulk`) are dropped without an answer, so two autoresponders can't email each other forever.
3. The `MAIL_LIMIT` rate limit counts emails per sender.
4. [postal-mime](https://github.com/postalsys/postal-mime) parses the email. `message.raw` is a stream that can only be read once, so the handler buffers it first.
5. It calls `ordersByEmail()` on the match's Durable Object, over RPC.

The Durable Object checks the token's hash against this round's and last round's reply addresses, then asks D1 whether the email came from that seat's confirmed address. Email can be forwarded, so knowing the address isn't enough. If either check fails, the handler rejects the email with `setReject()`. The sender's own mail server tells them it bounced, and the game never emails an address it can't vouch for.

Then `parseOrders()` reads the email line by line, stopping at the first line of the quoted report (`## Write your orders above this line ##`), a line such as `On Monday, ... wrote:`, or a signature marker. It understands systems by name or id, in any case, and orders such as:

```
Corona to Kestrel
1. Corona -> Kestrel
Helios Prime holds
Ember Reach supports Corona to Cinder Gate
hold all
```

Lines that mention no system, such as greetings, are skipped. A line that mentions a system but can't be read, gives an order to someone else's fleet, breaks the rules or gives a fleet a second order is listed as a problem, and then nothing from the email is sealed. The browser only offers legal orders, but an email can say anything, so each one is checked with the engine's `checkOrder()`. A commander shouldn't find out after the deadline that half of their orders were dropped.

Valid orders are sealed exactly as if they'd arrived over the WebSocket, with the same `lockOrders()`. If they were the last orders the round was waiting for, it resolves. Either way, the sender gets a receipt through the queue: what was sealed, or which lines were wrong. A reply to last round's report gets a receipt saying it's too late.

## Replays in R2

While a match is played, its Durable Object stores each round's report under its own key (`round:1`, `round:2`, ...), along with the board before round 1. When the match ends, `#archive()` puts them together into one JSON file and writes it to R2 as `replays/<CODE>.json`, before anyone is told the match is over. Local matches are archived too.

A replay has the map, the commanders' names, the starting board, every round's orders and events, and the final board. It has no seat tokens, reply addresses or player IDs. If the R2 write fails, `archived` stays false in the match record and the object tries again the next time someone connects, as it does for D1 results.

`GET /api/matches/:code/replay` streams the file from R2. It passes the request headers to `get()` as `onlyIf`, so a browser that already has the file and sends `If-None-Match` gets a 304 with no body. R2 has no egress fees, so downloads cost nothing however often a replay is shared. The victory screen and the final report both link to it.

## Rate limits

Each Worker request that changes something counts against the caller's IP address through the [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/). Costly requests count more, using the `delta` option:

| Request | Counts |
|---|---|
| `POST /api/players` (sign-up) | 10 |
| `POST /api/me/email` (sends an email) | 10 |
| `DELETE /api/me` | 5 |
| `POST /api/matches` (a new Durable Object) | 3 |
| Anything else that isn't a GET | 1 |

Over the limit, the Worker answers 429 with `Retry-After: 60` before doing anything else. The counts are approximate and kept separately in each Cloudflare location, which is fine for slowing a script down and wrong for anything like billing.

GET requests aren't counted here. Floods of those, and floods in general, are for Cloudflare's DDoS protection and the zone's [WAF rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/), which stop requests before they reach the Worker. A zone on the Free plan gets one rate limiting rule, enough for a per-IP limit on `/api/` paths.

## Privacy, and deleting a player

Storing email addresses makes the game responsible for them. The **Privacy** link in the footer, also at `/privacy`, lists everything the game keeps and for how long, including Cloudflare's own logs. Its text is in [`src/privacy.ts`](../src/privacy.ts) so you can change it for your own copy.

**Account** has **Delete my player**. It runs one D1 batch that deletes your results and your player row. Sessions and the email address go with the player through `ON DELETE CASCADE`. Results don't cascade, on purpose, so the batch deletes them first. Then the leaderboard in KV is published again without you. If you're still in a match, its result later skips you: `insertMatchPlayer` only inserts players that still exist, instead of failing the whole batch on the foreign key.

## Things that surprise people

### Subaddressing is off by default

Without it, `orders+dn84pj-...@your-domain` doesn't match the rule for `orders@your-domain`, and replies go to the catch-all rule or bounce. Turn it on in the dashboard under **Compute** > **Email Service** > **Email Routing** > **Settings**.

### Workers Free can't email your players

Email Routing is free on every plan. Email Sending to arbitrary recipients needs [Workers Paid](https://developers.cloudflare.com/email-service/platform/pricing/), which includes 3,000 emails a month. On Workers Free, the game can only send to [verified destination addresses](https://developers.cloudflare.com/email-service/configuration/email-routing-addresses/#destination-addresses) in your account, and other sends fail with `E_RECIPIENT_PLAN_RESTRICTED`. The consumer drops those, so the rest of the game keeps working. You can test with your own verified address.

### A `+` in a URL is a space

The local email endpoint takes the recipient in the query string. Paste `to=orders+...` into a URL and the `+` arrives as a space, so the Worker sees an address it doesn't recognise. `curl --url-query` encodes it. The exercise below uses it.

### Email Service checks headers

`List-Unsubscribe` must hold an HTTPS link, and headers the platform sets itself, such as `Date`, are refused. A refused header fails the whole send, permanently. The consumer only adds `List-Unsubscribe` when the site is on HTTPS, so local development leaves it out.

### Locally, nothing is sent

`npm run dev` simulates Email Service. Each email is printed in the dev server's terminal and saved under `.wrangler/tmp/email/`. Incoming email is simulated by POSTing a raw message to `/cdn-cgi/local/email`. Neither checks DNS, subaddressing or the plan, so test those on a deployed copy.

### Alarms aren't timers in your code

An alarm belongs to the object's storage, not to a running request. It survives deploys and restarts, and an object with nobody connected still wakes up. `setTimeout` in a Durable Object only lasts as long as the object stays in memory.

### `namespace_id` is per account

Two Workers in one account with the same `namespace_id` share counters. If another of your Workers already uses 3001 or 3002, change the numbers in `wrangler.jsonc`.

### Testing without workerd

[`worker/test/play-by-mail.test.ts`](../worker/test/play-by-mail.test.ts) runs the deadline logic, the order parser, reply addresses and the emails as plain functions. [`worker/test/mail.test.ts`](../worker/test/mail.test.ts) checks the queue consumer with stand-ins for Email Service and D1, and [`tools/test/sql.test.ts`](../tools/test/sql.test.ts) runs the new statements against SQLite. [`scripts/smoke-mail.mjs`](../scripts/smoke-mail.mjs) plays a two-round match against the dev server, confirming addresses, replying by email, waiting for the alarm and downloading the replay. It takes about two minutes:

```sh
node scripts/smoke-mail.mjs http://localhost:5173
```

## Exercise: a round by email

Play a round by email from the terminal: confirm an address, reply to a turn report, let the alarm resolve the round, then download the replay. Add a line to `.env` so the game turns email on (locally any domain works, because nothing is sent), and restart `npm run dev`:

```sh
DOE_EMAIL_DOMAIN=example.com
```

Work in a second terminal, from the repo root, with [`jq`](https://jqlang.org). This shell function prints the newest saved email:

```sh
latest() { cat "$(ls -t .wrangler/tmp/email/*/email-text/*.txt | head -1)"; }
```

### Add and confirm an address

Sign up and add an address. Locally the Turnstile test keys accept the dummy token:

```sh
curl -s -c jar.txt -X POST localhost:5173/api/players -H 'content-type: application/json' \
  -d '{"callsign":"Mail Pilot","turnstile":"XXXX.DUMMY.TOKEN.XXXX"}' | jq -c .player
curl -s -b jar.txt -X POST localhost:5173/api/me/email -H 'content-type: application/json' \
  -d '{"email":"pilot@example.com","turnstile":"XXXX.DUMMY.TOKEN.XXXX"}' | jq -c '{email, route: [.trace.steps[].service]}'
```

```json
{"id":"f81034ac-e423-421a-b8b9-51b4ccb437fc","callsign":"Mail Pilot"}
{"email":{"address":"pilot@example.com","confirmed":false},"route":["Worker","Rate limit","D1","Turnstile","D1","Queues"]}
```

The route ends at the queue: the request returned before the email was sent. A few seconds later the dev server's terminal shows the consumer sending it. Read it, then look at the row in D1:

```sh
latest
npx wrangler d1 execute DB --local --json --command \
  "SELECT address, confirmed_at, confirm_hash IS NOT NULL AS has_hash FROM emails WHERE address = 'pilot@example.com'" | jq -c '.[0].results'
```

```
Someone signed in to Dominion of the Edge asked to send turn reports for their matches to this address.

Confirm this address: http://localhost:5173/email/confirm?token=SPAHr2vOum6qlNjwIzbV2btTaQoexZEze3hWGbKNU6Y

The link works for 24 hours. If you didn't ask for this, ignore this email: nothing else will be sent to you.
```

```json
[{"address":"pilot@example.com","confirmed_at":null,"has_hash":1}]
```

Opening the link shows a page with a button, and the button POSTs the token. Do the same with curl, twice:

```sh
TOKEN=$(latest | grep -o 'token=[A-Za-z0-9_-]*' | cut -d= -f2)
for i in 1 2; do
  curl -s -X POST localhost:5173/api/email/confirm -H 'content-type: application/json' -d "{\"token\":\"$TOKEN\"}" | jq -c 'del(.trace)'
done
curl -s -b jar.txt localhost:5173/api/me | jq -c .email
```

```json
{"address":"pilot@example.com"}
{"error":"That link has expired or was already used. Add your address again to get a new one."}
{"address":"pilot@example.com","confirmed":true}
```

Ask for another confirmation email straight away and the upsert's `WHERE` refuses it with a 429.

### Get a turn report

Create an online match with a one-minute deadline, with you as Solar and a guest as Ultraviolet:

```sh
curl -s -b jar.txt -X POST localhost:5173/api/matches -H 'content-type: application/json' \
  -d '{"mode":"online","factions":["solar","ultraviolet"],"creatorFaction":"solar","maxRounds":2,"deadlineMinutes":1}' > match.json
CODE=$(jq -r .code match.json); SEAT=$(jq -r .token match.json)
jq -c .view.deadline match.json
RIVAL=$(curl -s -X POST localhost:5173/api/matches/$CODE/join -H 'content-type: application/json' \
  -d '{"faction":"ultraviolet","commander":"Rival"}' | jq -r .token)
latest
```

```json
{"minutes":1,"at":null}
```

```
## Write your orders above this line ##

MATCH DN84PJ, ROUND 1 OF 2

You command the Solar Directorate. Orders are due by Fri 11 Dec, 23:11 UTC. When the deadline passes, the round resolves, and fleets without orders hold.

YOUR FLEETS

- Helios Prime: can move to Corona, Ember Reach, Cinder Gate
- Corona: can move to Helios Prime, Cinder Gate, Kestrel
- Ember Reach: can move to Helios Prime, Cinder Gate, Ashfall Drift, Meridian

WORLDS HELD (11 WINS)

- Solar Directorate: 3 (you)
- Ultraviolet Syndicate: 3

HOW TO GIVE ORDERS

Reply to this email. Replies go to orders+dn84pj-zhzedeyxntey3rsp6dn55ehvasxefhvy@example.com, which takes orders for this round only, and only from the address this report was sent to.
...
```

The deadline had no time until the guest took the last seat. Only you got a report, because the guest has no address. You have a minute, so keep going.

### Reply with orders

Write a reply as a raw email and deliver it to the Worker's `email()` handler, as Email Routing would:

```sh
REPLY=$(latest | grep -o 'orders+[a-z0-9-]*@[a-z0-9.-]*[a-z]' | head -1)
printf 'From: pilot@example.com\r\nTo: %s\r\nSubject: Re: round 1\r\nMessage-ID: <reply-1@example.com>\r\n\r\nCorona to Kestrel\r\n' "$REPLY" > reply.eml
curl -s -X POST localhost:5173/cdn-cgi/local/email \
  --url-query from=pilot@example.com --url-query "to=$REPLY" --data-binary @reply.eml; echo
latest
```

```
Worker successfully processed email
Sealed your orders for round 1 of match DN84PJ:

- Corona moves to Kestrel

Fleets you didn't mention hold.

Until Fri 11 Dec, 23:11 UTC, a new reply replaces these orders.
...
```

Now send the same orders from a different address:

```sh
curl -s -X POST localhost:5173/cdn-cgi/local/email \
  --url-query from=someone@example.com --url-query "to=$REPLY" --data-binary @reply.eml; echo
```

```
Worker rejected email with the following reason: This address only takes orders from the commander it was sent to
```

Try a reply that mixes a good line with one for a fleet you don't have, such as `Umbra Prime holds`. The receipt lists the bad line, and nothing from that email is sealed.

### Let the alarm resolve the round

Don't seal anything for Ultraviolet. Wait for the deadline and check the match:

```sh
sleep 60
curl -s localhost:5173/api/matches/$CODE | jq -c '.lobby | {status, round}'
```

```json
{"status":"playing","round":2}
```

The dev server's terminal shows `{"event":"round_deadline",...,"missing":["ultraviolet"]}`, and `latest` shows the round 2 report: your fleet is at Kestrel and Ultraviolet held. Round 2 has its own one-minute deadline. Wait again and the alarm ends the match:

```sh
sleep 60
curl -s localhost:5173/api/matches/$CODE | jq -c '.lobby | {status, round}'
latest | head -4
```

```json
{"status":"finished","round":2}
```

```
MATCH DN84PJ IS OVER

You share the draw.
```

### Download the replay

```sh
curl -s localhost:5173/api/matches/$CODE/replay | jq -c '{format, rounds: (.rounds | length), seats}'
ETAG=$(curl -sI localhost:5173/api/matches/$CODE/replay | awk 'tolower($1) == "etag:" { print $2 }' | tr -d '\r')
curl -s -o /dev/null -w '%{http_code}\n' -H "If-None-Match: $ETAG" localhost:5173/api/matches/$CODE/replay
```

```json
{"format":"dominion-of-the-edge/replay","rounds":2,"seats":[{"faction":"solar","commander":"Mail Pilot"},{"faction":"ultraviolet","commander":"Rival"}]}
```

```
304
```

### Delete the player, then trip the rate limit

```sh
curl -s -b jar.txt -c jar.txt -X DELETE localhost:5173/api/me | jq -c '[.trace.steps[] | .service + ": " + .label]'
npx wrangler d1 execute DB --local --json --command "SELECT
  (SELECT COUNT(*) FROM players WHERE callsign = 'Mail Pilot') AS players,
  (SELECT COUNT(*) FROM emails WHERE address = 'pilot@example.com') AS emails" | jq -c '.[0].results'
```

```json
["Worker: DELETE /api/me","Rate limit: Under this address's limit","D1: Looked up the session","D1: Deleted the player, their results, sessions and email address","D1: Ran the leaderboard query","KV: Published the leaderboard","Worker: Cleared the session cookie"]
[{"players":0,"emails":0}]
```

Each `DELETE /api/me` counts 5 against the default limit of 120 a minute, even without a session, because the rate limit runs before anything else. How many get through depends on what else you sent in the last minute:

```sh
for i in $(seq 30); do curl -s -o /dev/null -w '%{http_code} ' -X DELETE localhost:5173/api/me; done; echo
```

```
401 401 401 401 401 401 401 401 401 401 401 401 401 401 401 401 401 401 401 401 401 401 401 429 429 429 429 429 429 429
```

The dev server refuses changes from your machine for the next minute.

## Deploy your own copy

Follow [Deploy your own copy](../README.md#deploy-your-own-copy) in the README. Email is optional: without it, deadlines, replays and rate limits all work, and nobody gets email. To turn it on:

1. Add your domain to Cloudflare, on the same account, and set `DOE_EMAIL_DOMAIN` in `.env`.
2. Onboard it to Email Sending and enable Email Routing. Both add DNS records to the zone. `npx wrangler email sending dns get <domain>` and `npx wrangler email routing dns get <domain>` list them.
3. Turn on subaddressing under **Compute** > **Email Service** > **Email Routing** > **Settings**.
4. Decide about **Email preview**, under **Email Sending** > your domain > **Settings**. New sending domains have it on, which keeps a copy of every sent email for about seven days. The live game turns it off, and [`src/privacy.ts`](../src/privacy.ts) says so. If you leave it on, change that line.
5. Run `npm run db:migrate` to create the `emails` table.
6. Deploy. The first deploy creates the queue, the bucket and the routing rule for `orders@<domain>`.

Sending to anyone other than your own verified addresses needs Workers Paid. Consider a [notification](https://developers.cloudflare.com/notifications/) for usage, and your own numbers in `DOE_RATE_LIMIT_API` and `DOE_RATE_LIMIT_MAIL`.

Mail and deadlines log structured JSON (`round_deadline`, `mail_sent`, `mail_retry`, `mail_dropped`, `orders_by_email`, `match_archived`), so you can follow them in Workers Logs.

## Next

[Chapter 4: AI commanders](04-ai-commanders.md) fills empty and abandoned seats. A commander who stops replying still holds every round until the match ends, and Chapter 4 adds AI players that read the board and write their own orders, with the Agents SDK, Workers AI and AI Gateway.
