# Chapter 5: Tournaments

Four commanders enter the Rim Cup. Seed 2 beats seed 3 while the other semifinal still has hours to run. Who remembers that seed 2 has a place in the final if every player closes the game?

The Workflow does. Each match still belongs to one Durable Object. The Workflow starts both semifinals and waits for their results. The public draw lives in D1, so a spectator can see who went through without opening either match.

## What runs where

| Where | Job |
|---|---|
| [Browser](../src/components/Tournaments.tsx) | Lists recent tournaments, opens a shareable draw and connects a commander to their match. |
| [Worker](../worker/index.ts) | Looks up the player's session, takes entries and starts one Workflow when the field fills. |
| [Organiser page](../worker/organiser.ts) | Checks the Access application token before serving the form or accepting it. |
| [D1](../migrations/0004_tournaments.sql) | Stores the rules, numbered entries, match codes, results and champion. |
| [Workflow](../worker/tournament-workflow.ts) | Seeds the draw, starts a stage, waits for results and advances the winners. |
| [Match](../worker/match.ts) | Runs the round clock, saves orders, sends statistics to Analytics Engine and wakes the Workflow when the match ends. |

## Configuration

The Worker exports `TournamentWorkflow` alongside `Match` and `Commander`. These bindings in [wrangler.jsonc](../wrangler.jsonc) give the Worker and the match objects access to the same Workflow and dataset:

```json
{
  "workflows": [
    { "binding": "TOURNAMENTS", "name": "dominion-tournaments", "class_name": "TournamentWorkflow" }
  ],
  "analytics_engine_datasets": [{ "binding": "ORDERS", "dataset": "dominion_orders" }]
}
```

The [Analytics Engine dataset](https://developers.cloudflare.com/analytics/analytics-engine/get-started/) appears on the first write. For the organiser page, [vite.config.ts](../vite.config.ts) reads `DOE_ACCESS_ISSUER` and `DOE_ACCESS_AUD` from `.env`. Both default to empty. You can run the exercise below with the organiser page closed.

## Who gets a seat

An organiser chooses four or eight seats, two to twelve rounds per match and one minute to a day per round. The form redirects to `/tournaments/<id>`. Share that link. Anyone can read the draw. To enter, sign up on the device you plan to play on and press **Enter as** next to your callsign. Stay signed in on that device.

The [entry statement](../worker/sql.ts) counts the seats and takes the next one in the same SQL statement. A unique constraint stops a second click from taking two places. When the field fills, the Worker uses the tournament ID as the [Workflow instance ID](https://developers.cloudflare.com/workflows/build/workers-api/). Two requests can see a full field. The second `createBatch` can report that the ID already exists, which counts as success here. If the start request fails before it reaches Workflows, a registered player can press **Retry start**.

Each match starts with both seats taken. The clock runs even if neither commander visits. Pressing **Play match** asks the Durable Object for a seat token. It compares the player ID from the session with the one it saved for that faction. A callsign or a match code alone won't open the seat. The rules for missed deadlines and stand-ins still apply.

## How a stage runs

[The bracket rules](../worker/bracket.ts) put seeds 1 and 4 in one semifinal and 2 and 3 in the other. The first entrant is seed 1. An eight-seat field starts with 1 against 8, 4 against 5, 2 against 7 and 3 against 6. The first seed in each pair commands Solar and the second commands Cobalt.

1. `step.do` saves the draw and one copy of the map for the tournament. Another step saves candidate match codes. [Workflows saves step results](https://developers.cloudflare.com/workflows/build/rules-of-workflows/), so a retry uses the same codes. `startDuel` recognises its tournament, stage and slot. It won't restart the clock or overwrite an unrelated game.
2. Each match gets its own [event type](https://developers.cloudflare.com/workflows/build/events-and-parameters/), such as `finished-ABC234`. When the final round resolves, the match saves the board and sets a retry alarm before calling `sendEvent`. The Workflow uses `step.waitForEvent` and reads the result from the match itself. An early event can wait in the buffer. A missed notification gets a second chance when the wait expires, fifteen minutes after the maximum scheduled match length.
3. The Workflow records each winner in D1. It waits for the whole stage and pairs the winners in slot order. A draw advances the earlier entrant but remains a draw on the leaderboard. `step.sleep` gives the players five seconds between stages. The last result names the champion.

## Which openings win most often?

[The match](../worker/analytics.ts) calls `writeDataPoint` after saving each round. The `order` rows describe what the engine resolved, including holds for missing orders. Sealing and unsealing a draft doesn't add rows. The [write is non-blocking](https://developers.cloudflare.com/workers/examples/analytics-engine/). Statistics are best effort and never decide a match.

At the end the match reads round 1 again. For each faction it sorts that faction's opening orders and joins them into a single string. A fleet's starting world identifies it. Two players who submit the same orders in a different sequence count towards the same opening. The extra `opening` rows put the outcome on the same row as the opening, so the query needs no match IDs.

| Column | `order` row | `opening` row |
|---|---|---|
| `index1` | Map ID | Map ID |
| `blob1`, `blob2`, `blob3` | Row kind, mode, faction | Row kind, mode, faction |
| `blob4`, `blob5` | Order, outcome | All first-round orders, win/draw/loss |
| `blob6` | Hold, move or support | Unused |
| `double1` | Round | 1 for a sole win, 0 otherwise |
| `double2`, `double3` | Strength, destroyed flag | Unused |

Once deployed matches have finished, send this query to the [Workers Analytics Engine SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/) at `https://api.cloudflare.com/client/v4/accounts/<account_id>/analytics_engine/sql` with account analytics read permission:

```sql
SELECT index1 AS map, blob3 AS faction, blob4 AS opening,
       SUM(_sample_interval) AS played,
       SUM(_sample_interval * double1) / SUM(_sample_interval) AS win_rate
FROM dominion_orders
WHERE timestamp > NOW() - INTERVAL '7' DAY
  AND blob1 = 'opening' AND blob2 = 'tournament'
GROUP BY index1, blob3, blob4
ORDER BY win_rate DESC, played DESC
LIMIT 20
```

Look at `played` before trusting a high win rate. An opening with one win in one attempt tops the table. The sample weights account for sampling, and draws count as games played. The dataset contains no callsigns, messages, player IDs or match codes. [Analytics Engine keeps points for three months](https://developers.cloudflare.com/analytics/analytics-engine/limits/).

## Things that surprise people

- A login for the whole domain would also block spectators. Both the form and its POST go to `/api/organiser`. This is a real Worker route under `/api/*`, not a button hidden by React.
- The Worker checks the [Access token](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) in `Cf-Access-Jwt-Assertion`. It gets signing keys from the configured team domain. A valid signature for another application still fails the audience check. The POST also checks the form's origin.
- A deleted player leaves a numbered place in the draw. A later entrant cannot inherit their results. Existing matches and replays keep the names the players saw.
- The Signal log shows the call to the dataset binding. Only a query against the deployed dataset can confirm what reached it.

## Testing

Run `npx vitest run`. The bracket tests cover upsets and draws. The SQLite tests apply the real migrations and check duplicate entries, capacity and deleted players. The duel tests check reserved seats, unattended deadlines and the fields sent to Analytics Engine. The organiser tests sign short-lived tokens with a local key pair and supply the public key in place of the remote certificate response.

## Exercise: play a whole bracket

Follow the [local setup](../README.md#run-it-locally) through the migrations. Use the Turnstile test keys. Start the dev server with the model and mail turned off:

```sh
DOE_AI_MODEL= DOE_EMAIL_DOMAIN= npx vite dev --port 5199 --strictPort
```

In another terminal, from the repository root, run:

```sh
node scripts/smoke-tournaments.mjs http://localhost:5199
```

Here's the output of a local run:

```text
Public register available. Organiser page requires sign-in.
Four seeds registered. Guest refused. Repeat entry kept one seat.
Stage 1, match 2: #2 vs #3, draw
Stage 1, match 1: #1 vs #4, draw
Stage 2, match 1: #1 vs #2, draw
Champion: seed #1. Three replays and six round traces checked.
```

[The script](../scripts/smoke-tournaments.mjs) inserts a Rim Cup into local D1. It registers four players through the API and uses real WebSockets to hold every fleet for two rounds. The second semifinal finishes first. The final still lists seed 1 first. Open **Tournaments**, select **Rim Cup** and download a replay. In **Signal log**, pick the bracket request to see the Workflow code.

The exercise leaves its players and games in local storage. Leave a minute between smoke scripts so the request counters reset. Against a deployed hostname this script only reads the register and checks that the organiser page requires sign-in.

## Deploy your own copy

1. For a new installation, follow the [deployment guide](../README.md#deploy-your-own-copy). For an existing Chapter 4 installation, run `npm run db:migrate` to apply `0004_tournaments.sql` before updating the Worker. Review [Workflows pricing](https://developers.cloudflare.com/workflows/reference/pricing/) and [Analytics Engine pricing](https://developers.cloudflare.com/analytics/analytics-engine/pricing/) for your account.
2. On your custom domain, create a [self-hosted Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) for the [path](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/) `/api/organiser`. Add an Allow policy for the organisers only. Keep the public draw outside that path.
3. Set `DOE_ACCESS_ISSUER` in `.env` to the team domain including `https://`, for example `https://example.cloudflareaccess.com`. Set `DOE_ACCESS_AUD` to the application's **Application Audience (AUD) Tag** under **Additional settings**.
4. Run `npm run deploy`. Check the public register and the sign-in requirement with `node scripts/smoke-tournaments.mjs https://your-domain.example`.
5. Sign in as an organiser and open registration. Check the share link in a separate browser. Play a bracket, inspect its Workflow steps and run the opening query above.

## Next

[Chapter 6: Defending the Edge](06-defending-the-edge.md) adds fair-use budgets, controls for inactive matches and a private daily cost report. Organisers can also cancel registration before a bracket fills.
