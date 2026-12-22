// Operator only. Read the deployed game's resource bindings and daily totals.
// No provider credential is copied to the Worker, the report or D1.
import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { loadEnv } from "vite";
import { costItems, costSeries, renderCosts } from "../worker/costs.ts";

const sync = process.argv.includes("--sync");
const config = loadEnv("production", process.cwd(), "");
const account = config.CLOUDFLARE_ACCOUNT_ID;
const script = "dominion-of-the-edge";
const now = Date.now();
const days = costSeries(now, [], []);
const first = days.at(-1).day;
const last = days[0].day;
const root = `accounts/${account}`;

function wrangler(...args) {
  return execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: "pipe", timeout: 45000 });
}

async function collect() {
  if (!/^[a-f0-9]{32}$/i.test(account ?? "")) throw Error("account");
  const { token } = JSON.parse(wrangler("auth", "token", "--json"));
  if (!token) throw Error("login");
  async function api(path, body) {
    const r = await fetch(`https://api.cloudflare.com/client/v4/${path}`, {
      method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw Error("provider response");
    const json = await r.json();
    if (json.errors?.length || json.success === false) throw Error("query");
    return json.result ?? json.data;
  }

  const settings = await api(`${root}/workers/scripts/${script}/settings`);
  const bindings = Object.fromEntries(settings.bindings.map((b) => [b.name, b]));
  const db = bindings.DB?.database_id ?? bindings.DB?.id;
  if (!/^[a-f0-9-]{32,36}$/i.test(db ?? "")) throw Error("database");
  const d1 = (sql, params) => api(`${root}/d1/database/${db}/query`, { sql, params });
  const [usage] = await d1("SELECT day, turns, neurons FROM ai_usage WHERE day >= ?1 ORDER BY day DESC LIMIT 7", [first]);
  const queueName = bindings.MAIL?.queue_name;
  const queues = queueName ? await api(`${root}/queues?name=${encodeURIComponent(queueName)}`).catch(() => []) : [];
  const queue = queues.find((q) => q.queue_name === queueName)?.queue_id;
  const namespaces = [bindings.MATCH?.namespace_id, bindings.COMMANDER?.namespace_id];
  const tasks = [];
  function metric(dataset, field, resource, selection, values, dimensions = "", condition = "") {
    if (!resource || (Array.isArray(resource) && !resource.every(Boolean))) {
      console.warn(`No game binding for ${dataset}.`);
      return;
    }
    tasks.push(async () => {
      const query = `query Costs($account: string!) { viewer { accounts(filter: {accountTag: $account}) {
        series: ${dataset}(limit: 1000, filter: {date_geq: "${first}", date_leq: "${last}", ${field}: ${JSON.stringify(resource)} ${condition}}) {
          dimensions { date ${dimensions} } ${selection}
        }
      } } }`;
      try {
        const data = await api("graphql", { query, variables: { account } });
        const rows = data.viewer.accounts[0].series;
        if (!Array.isArray(rows) || rows.length >= 1000) throw Error("missing or truncated");
        for (const row of rows) {
          const day = days.find((d) => d.day === row.dimensions.date);
          if (!day) continue;
          for (const [key, value] of Object.entries(values(row))) {
            if (Number.isFinite(value) && value >= 0) day.metrics[key] = (day.metrics[key] ?? 0) + value;
          }
        }
      } catch {
        console.warn(`No reading for ${dataset}.`);
      }
    });
  }

  metric("workersInvocationsAdaptive", "scriptName", script, "sum { requests cpuTimeUs }", ({ sum }) => ({ requests: sum.requests, cpu: sum.cpuTimeUs / 1000 }));
  metric("durableObjectsInvocationsAdaptiveGroups", "namespaceId_in", namespaces, "sum { requests }", ({ sum, dimensions }) => ({
    objects: sum.requests / (/websocket.*message/i.test(dimensions.type) ? 20 : 1),
  }), "type");
  metric("durableObjectsPeriodicGroups", "namespaceId_in", namespaces, "sum { duration rowsRead rowsWritten }", ({ sum }) => ({ duration: sum.duration, doRead: sum.rowsRead, doWrite: sum.rowsWritten }));
  metric("d1AnalyticsAdaptiveGroups", "databaseId", db, "sum { rowsRead rowsWritten }", ({ sum }) => ({ read: sum.rowsRead, write: sum.rowsWritten }));
  metric("d1StorageAdaptiveGroups", "databaseId", db, "max { databaseSizeBytes }", ({ max }) => ({ dbBytes: max.databaseSizeBytes }));
  metric("kvOperationsAdaptiveGroups", "namespaceId", bindings.CONTENT?.namespace_id, "sum { requests }", ({ sum, dimensions }) => {
    if (/^read|get/i.test(dimensions.actionType)) return { kvRead: sum.requests, kvWrite: 0 };
    if (/write|list|delete|put/i.test(dimensions.actionType)) return { kvWrite: sum.requests, kvRead: 0 };
    return {};
  }, "actionType");
  metric("kvStorageAdaptiveGroups", "namespaceId", bindings.CONTENT?.namespace_id, "max { byteCount }", ({ max }) => ({ kvBytes: max.byteCount }));
  metric("r2OperationsAdaptiveGroups", "bucketName", bindings.ARCHIVE?.bucket_name, "sum { requests }", ({ sum, dimensions }) => {
    if (/^(get|head)/i.test(dimensions.actionType)) return { gets: sum.requests, puts: 0 };
    if (/^(put|list|copy|create|complete|upload)/i.test(dimensions.actionType)) return { puts: sum.requests, gets: 0 };
    return {};
  }, "actionType");
  metric("r2StorageAdaptiveGroups", "bucketName", bindings.ARCHIVE?.bucket_name, "max { payloadSize metadataSize }", ({ max }) => ({ r2Bytes: max.payloadSize + max.metadataSize }));
  metric("queueMessageOperationsAdaptiveGroups", "queueId", queue, "sum { billableOperations }", ({ sum }) => ({ queue: sum.billableOperations }));
  metric("workflowsAdaptiveGroups", "workflowName", "dominion-tournaments", "sum { stepCount }", ({ sum }) => ({ steps: sum.stepCount }));
  if (config.DOE_EMAIL_DOMAIN) metric("emailSendingAdaptiveGroups", "sendingDomain", config.DOE_EMAIL_DOMAIN, "count", ({ count }) => ({ email: count }), "", ", isLastEvent: 1, isVerifiedRecipient: 0");

  for (let i = 0; i < tasks.length; i += 3) await Promise.all(tasks.slice(i, i + 3).map((read) => read()));
  const snapshots = days.filter((d) => Object.keys(d.metrics).some((k) => k !== "turns" && k !== "neurons")).map((d) => {
    const { turns, neurons, ...totals } = d.metrics;
    return { day: d.day, collected_at: now, metrics: JSON.stringify(totals) };
  });
  if (!snapshots.length) throw Error("no analytics");
  const series = costSeries(now, snapshots, usage.results);
  const report = String(await renderCosts(series, true));
  if (/<link\b|<script\s+src|@import|url\(http|src="http/i.test(report)) throw Error("external dependency");
  mkdirSync(".wrangler", { recursive: true });
  const tmp = `.wrangler/daily-costs.${process.pid}.tmp`;
  writeFileSync(tmp, report, { mode: 0o600 });
  renameSync(tmp, ".wrangler/daily-costs.html");
  for (const day of series) {
    const items = costItems(day).filter((item) => item.usd !== null);
    const value = items.length ? `$${items.reduce((n, i) => n + i.usd, 0).toFixed(6)}` : "Unknown";
    console.log(`${day.day}  ${value}  ${items.length}/9 services with readings`);
  }
  console.log("Local dashboard: .wrangler/daily-costs.html (USD before allowances)");
  if (sync) {
    await d1(`INSERT INTO cost_days(day, collected_at, metrics)
      SELECT json_extract(value, '$.day'), json_extract(value, '$.collected_at'), json_extract(value, '$.metrics') FROM json_each(?1) WHERE true
      ON CONFLICT(day) DO UPDATE SET collected_at = excluded.collected_at, metrics = excluded.metrics
      WHERE excluded.collected_at >= cost_days.collected_at`, [JSON.stringify(snapshots)]);
    console.log("Updated the private organiser dashboard.");
  }
}

collect().catch(() => {
  console.error("Cost collection failed. Check the account setting, Wrangler login and permissions. Sync needs migration 0006.");
  process.exitCode = 1;
});
