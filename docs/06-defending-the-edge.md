# Chapter 6: Defending the Edge

If two commanders ask for the last model turn of the day at the same time, only one should get it. Both players still need orders. This chapter lets D1 decide who gets the turn and sends the other seat to the rules commander.

## What runs where

| Where | Job |
|---|---|
| Browser | Keeps the roster during a Turnstile check, shows who last chose the AI orders and lets you mute a faction in one tab. |
| Worker | Checks the browser origin, counts match starts and connections and verifies Turnstile when needed. |
| Match Durable Object | Limits open sockets and message bursts, checks seat tokens and closes inactive games. |
| Commander Agent | Reserves a model call before planning. Falls back to the rules commander if it cannot reserve one. |
| D1 | Counts open lobbies and daily turns. Stores aggregate cost snapshots for the organiser. |
| Analytics Engine and Workers Logs | Count events and record operational details. |
| Operator's computer | Reads game usage through Cloudflare APIs and calculates a daily estimate. |

## Configuration

[wrangler.jsonc](../wrangler.jsonc) gives `CREATE_CHECK` a separate namespace from the existing API and mail counters. Choose a unique namespace ID on your account. For a production build, `DOE_CREATE_CHECK` in `.env` overrides the default match-start threshold. Keep it low enough that the ordinary API allowance still leaves room for submitting the check. The two Turnstile keys from Chapter 2 serve this form too.

Apply [0005](../migrations/0005_defence.sql) and [0006](../migrations/0006_daily_costs.sql) with `npm run db:migrate:local` before running the current game locally. The second migration adds the table for the private cost dashboard. It doesn't need billing credentials on the Worker.

## Let ordinary games start immediately

The [Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) counts approximately at each Cloudflare location. The regular API counter still applies. A separate counter checks how often one address starts matches. If it asks for a check, the setup form keeps your choices, loads Turnstile and lets you submit again. The Worker sends the response to [Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/) and checks the hostname and `match` action. Without Turnstile keys, a busy player can wait a minute instead.

Online matches waiting for friends reserve one of eight lobby places per creator. Filling the last seat releases the place. Reservations expire after seven days even if a release fails. A game against AI starts immediately and needs no lobby reservation.

Signed-in creators use a hash derived from their player ID. Guests get a random, one-day HttpOnly cookie. A guest allowance belongs to that browser, not a verified person. The game-wide model cap applies across browsers. A shared network can trigger the extra check without forcing all its players to share one registered player's allowance.

## A model turn has three budgets

[reserveTurn](../worker/defence.ts) uses one conditional insert in [worker/sql.ts](../worker/sql.ts). It checks the current UTC day against these allowances:

- The game's `AI_DAILY_TURNS`, including any calls already counted before the upgrade.
- 18 model turns per match, shared across its AI seats.
- 12 turns for a guest creator or 24 for a registered creator across their matches.

The insert fires a trigger that increments the daily count. If the insert returns no row, no budget was charged. If D1 can't answer, the Agent plays by the rules. The budget key stays out of the model prompt and the public match view. Older games and tournament stand-ins use the match and game-wide budgets without a separate creator allowance.

Watch the standings after a turn. **Workers AI** and **Rules** identify the last planner. The game counts calls before it knows whether they will succeed. A failed model request still uses a turn. Setting `DOE_AI_DAILY_TURNS=0` for a build stops new model calls. The cap controls calls, while the [model price](https://developers.cloudflare.com/workers-ai/platform/pricing/) depends on usage.

## Keep connections and games bounded

The [browser](../src/match-client.ts) offers `doe.v1` and a seat value in the WebSocket handshake. The match checks the hash and returns only `doe.v1`. Keep the handshake headers private. The match URL and the Signal log omit the seat value. The Worker checks a browser's Origin against the request site. Command-line clients without an Origin still need a seat. The session lookup also checks the one-year lifetime on the server.

Each seat can open five connections. Each connection counts incoming messages in a ten-second window. The [hibernation attachment](https://developers.cloudflare.com/durable-objects/examples/websocket-hibernation-server/) keeps that counter when the object sleeps. The browser waits before reconnecting after a burst. In the comms panel, **Mute** hides a faction in this tab. Other players still see its messages.

[The match alarm](https://developers.cloudflare.com/durable-objects/api/alarms/) wakes for the earliest pending job. A new lobby expires seven days after creation. Once play starts, a game without a round clock expires after 30 days without a match update. Opening a tab alone doesn't count. The alarm checks the saved state before clearing the board and round reports. A marker reserves the old code. Separate Agent journals remain. Timed games in play, tournaments, finished matches and matches created before Chapter 6 don't use this cleanup.

## Browser and operator controls

[Static asset headers](https://developers.cloudflare.com/workers/static-assets/headers/) come from [public/_headers](../public/_headers). The Worker sets its own headers for API responses. The site blocks framing and object embeds. The wider resource policy runs in report-only mode. A report increments a counter without saving the submitted URLs. Check the browser console for details before tightening the policy.

The organiser can cancel registration while seats are still available. A single D1 update checks that the tournament is still open. Once the last player enters, the organiser cannot cancel it through this form. A cancelled tournament stays visible with its status.

Two optional settings live outside the repository:

- Review [WAF custom rules](https://developers.cloudflare.com/waf/custom-rules/) on the game zone. Scope any interactive challenge to browser navigation so the game can keep using JSON requests, sockets and mail links. The Worker handles the extra check on match creation.
- [Independent MFA](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/independent-mfa/) can add a second factor to the organiser application only. Keep the public tournament register outside its policy.

## Daily costs

Run these commands from the repository root with an active Wrangler login and `CLOUDFLARE_ACCOUNT_ID` set in `.env`. The collector reads the deployed Worker named `dominion-of-the-edge`. If you rename your Worker or tournament Workflow, update [the collector](../scripts/costs.mjs) to match.

```sh
npm run costs              # read usage, write the local report
open .wrangler/daily-costs.html
npm run costs -- --sync    # also update the organiser's D1 snapshots
```

The local file opens offline. The web version is **Daily costs** on `/api/organiser?view=costs`. It uses the same Access check as the tournament form. Both show seven UTC days, the collection time and a breakdown for the selected day. A daily job can run the sync command from a logged-in operator account. If the computer misses a run, the next one reads the last seven days again. A manual sync uses the same day keys, so it replaces readings rather than adding them twice.

The collector gets resource identifiers from the deployed bindings and reads aggregate [GraphQL analytics](https://developers.cloudflare.com/analytics/graphql-api/). D1 supplies the AI usage ledger. The report shows the estimated value of measured consumption at published marginal prices, before shared allowances. A missing input is excluded. An empty dataset can mean no activity or delayed data. The report marks it unknown.

| Service | What the estimate covers |
|---|---|
| [Workers](https://developers.cloudflare.com/workers/platform/pricing/) | Requests and CPU milliseconds for the game script. Static asset requests have no separate charge. |
| [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) | Match and Commander request units, GB-seconds and SQLite rows. Includes Agents, alarms and sockets. Stored bytes excluded. |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/) and [KV](https://developers.cloudflare.com/kv/platform/pricing/) | Database rows, key operations and storage. |
| [R2](https://developers.cloudflare.com/r2/pricing/) | Standard replay bucket operations and storage. The rate assumes an existing subscription. |
| [Queues](https://developers.cloudflare.com/queues/platform/pricing/) and [Email Service](https://developers.cloudflare.com/email-service/platform/pricing/) | Mail queue operations and an estimate from final events for non-verified destinations on the sending domain. Shared domains can include other senders. |
| [Workflows](https://developers.cloudflare.com/workflows/reference/pricing/) | Tournament `step.do` count only. State, CPU and request costs are outside this row. |
| [Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) | Estimated neurons at the published rate. [AI Gateway core features](https://developers.cloudflare.com/ai-gateway/reference/pricing/) have no separate usage charge. |

Storage uses peak bytes divided by the number of days in the calendar month. Sampling, late events and billing increments can all change the result. The report excludes shared plan costs, WAF, Access, Rate Limiting and [Workers Logs](https://developers.cloudflare.com/observability/pricing/). See [Turnstile plans](https://developers.cloudflare.com/turnstile/plans/) and [Analytics Engine pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/) for the current terms.

For actual account overages on pay-as-you-go accounts, use [Billing, Billable Usage](https://developers.cloudflare.com/billing/manage/billable-usage/). It covers the account's billing period and excludes fixed subscriptions. A [budget alert](https://developers.cloudflare.com/billing/manage/budget-alerts/) sends a notification. It doesn't stop a game.

## See what happened

In [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) look for `lobby_expired`, `game_expired` and `ai_turn_failed`. For daily control counts, run this through the [Analytics Engine SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/):

```sql
SELECT blob2 AS decision, SUM(_sample_interval) AS events
FROM dominion_orders
WHERE blob1 = 'guard' AND timestamp > NOW() - INTERVAL '1' DAY
GROUP BY blob2 ORDER BY events DESC
```

The counter uses fixed labels such as `check_needed`, `check_passed` and `ai_budget`. It doesn't carry player details. The Chapter 5 opening query continues to select only `opening` rows.

## Things that surprise people

The Worker sees a socket upgrade but not every subsequent message. The match needs its own message counter. A rules turn can happen even when the game still has model turns left because one creator or match reached its allowance. And the game can show a positive usage estimate on a day when the account owes nothing for that usage.

## Testing

Run `npx vitest run`. The SQL tests cover reservations and cancellation. The organiser tests use local signing keys. The dashboard tests distinguish a missing reading from a measured zero and check the UTC date boundary. For a browser check, open one online match in two separate browser profiles. Post a message, mute that faction in the other profile, reload and unmute.

## Exercise: follow a guest lobby

Use the [local setup](../README.md#run-it-locally) and apply the migrations. Start the server without a remote model:

```sh
DOE_AI_MODEL= DOE_EMAIL_DOMAIN= npx vite dev --port 5199 --strictPort
```

In another terminal run:

```sh
node scripts/smoke-defence.mjs http://localhost:5199
```

Output from a local run:

```text
Public map: available, framing disabled.
Daily costs: organiser sign-in required.
Guest lobby: reserved, seven-day alarm set, start counted.
Solar connected: doe.v1, no seat token in the URL.
```

The script reads the trace from one new match, checks its expiration time and opens the Solar socket. It doesn't need to wait a week to check which alarm was scheduled.

## Deploy your own copy

1. Follow the [initial deployment instructions](../README.md#deploy-your-own-copy) for a new account. For an upgrade, run `npm run db:migrate` before `npm run deploy`. Confirm that migrations 0005 and 0006 applied. Keep the Access application on `/api/organiser`.
2. Run `node scripts/smoke-defence.mjs https://your-domain.example` to check the public headers and sign-in requirement. Refresh older open tabs to load the new socket handshake. Saved seats still work.
3. Run `npm run costs -- --sync` and open **Daily costs** as an organiser. Compare the timestamp with your local report. Run the same command manually or schedule it daily. Keep the operator login off the Worker.

## Next

Compare an active tournament day with a day of solo games. Check which services account for the difference before you change any allowance.
