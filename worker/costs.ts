// Pure rendering shared by the private organiser page and the local operator report.
import { html } from "hono/html";

export interface CostDay {
  day: string;
  collected_at: number | null;
  metrics: Record<string, number>;
}
type Item = { name: string; usage: string; usd: number | null; note: string };
const quantity = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });
const money = (value: number) => value === 0 ? "$0" : value < 0.000001 ? "<$0.000001" : `$${value.toFixed(6)}`;

// #region snippet:daily-costs
// Standard pay-as-you-go marginal rates. The account applies shared allowances later.
export function costItems({ day, metrics: m }: CostDay): Item[] {
  const rows: Item[] = [];
  const days = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
  const storage = (monthly: number) => monthly / 1e9 / days;
  const million = 1_000_000;
  function line(name: string, note: string, units: [string, string, number][]) {
    const known = units.filter(([key]) => Number.isFinite(m[key]) && m[key]! >= 0);
    const usage = known.map(([key, label]) => `${quantity(m[key]!)} ${label}`).join(" · ");
    const missing = units.filter((unit) => !known.includes(unit)).map(([, label]) => label);
    rows.push({ name, usage: usage || "No reading", usd: known.length ? known.reduce((total, [key, , price]) => total + m[key]! * price, 0) : null,
      note: [note, missing.length ? `Missing: ${missing.join(", ")}.` : ""].filter(Boolean).join(" ") });
  }
  line("Workers AI", m.turns === undefined ? "" : `${m.turns} reserved turns. Neurons are estimates.`, [["neurons", "neurons", 0.011 / 1000]]);
  line("Workers", "Game script only.", [["requests", "requests", 0.30 / million], ["cpu", "CPU ms", 0.02 / million]]);
  line("Durable Objects", "Match and Commander. Includes alarms and sockets. Stored bytes excluded.", [
    ["objects", "request units", 0.15 / million], ["duration", "GB-s", 12.50 / million],
    ["doRead", "rows read", 0.001 / million], ["doWrite", "rows written", 1 / million],
  ]);
  line("D1", "", [["read", "rows read", 0.001 / million], ["write", "rows written", 1 / million], ["dbBytes", "bytes", storage(0.75)]]);
  line("Workers KV", "", [["kvRead", "reads", 0.5 / million], ["kvWrite", "changes and lists", 5 / million], ["kvBytes", "bytes", storage(0.5)]]);
  line("R2", "Standard storage, existing subscription. Daily peak approximation.", [
    ["puts", "Class A", 4.5 / million], ["gets", "Class B", 0.36 / million], ["r2Bytes", "bytes", storage(day < "2027-03-15" ? 0.015 : 0.0185)],
  ]);
  line("Queues", "Mail queue.", [["queue", "operations", 0.40 / million]]);
  line("Email Service", "Sending domain estimate. Other senders on this domain can contribute. Routing is included.", [["email", "unverified-destination sends", 0.35 / 1000]]);
  line("Workflows", "Tournament steps only. Workflow state, requests and CPU excluded.", [["steps", "step.do calls", 0.80 / 100000]]);
  return rows;
}
// #endregion

export function costSeries(now: number, saved: { day: string; collected_at: number; metrics: string }[], ai: { day: string; neurons: number; turns: number }[], length = 7): CostDay[] {
  return Array.from({ length }, (_, i) => {
    const day = new Date(now - i * 86_400_000).toISOString().slice(0, 10);
    const snapshot = saved.find((s) => s.day === day);
    const metrics: Record<string, number> = snapshot ? JSON.parse(snapshot.metrics) : {};
    const usage = ai.find((a) => a.day === day);
    metrics.turns = usage?.turns ?? 0;
    if (usage?.turns && !usage.neurons) delete metrics.neurons;
    else metrics.neurons = usage?.neurons ?? 0;
    return { day, collected_at: snapshot?.collected_at ?? null, metrics };
  });
}

export function renderCosts(series: CostDay[], local = false) {
  const days = series.map((d) => {
    const rows = costItems(d);
    const total = rows.reduce((n, row) => n + (row.usd ?? 0), 0);
    return { ...d, rows, total };
  });
  const high = Math.max(...days.map((d) => d.total), 0.000001);
  const latest = Math.max(...days.map((d) => d.collected_at ?? 0));
  const subtotal = (d: typeof days[number]) => d.rows.every((r) => r.usd === null) ? "Unknown" : money(d.total);
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1"><title>Daily costs | Dominion of the Edge</title>
  <style>
  *{box-sizing:border-box}body{margin:0;background:#080d16;color:#eee7d8;font:16px/1.5 system-ui,sans-serif}
  main{margin:auto;width:min(1120px,92%);padding:36px 0 65px}header,footer,.ledger{display:flex;justify-content:space-between;gap:12px;align-items:baseline;flex-wrap:wrap}
  header{border-bottom:1px solid #525048;padding-bottom:12px}small,summary,header,nav,b,td:last-child{font:13px/1.5 ui-monospace,monospace}
  header,small{color:#ffbc57;letter-spacing:.08em;text-transform:uppercase}a{color:#6cddd3;text-underline-offset:4px}
  h1{font-size:clamp(32px,6vw,62px);letter-spacing:-.04em;margin:24px 0 0;line-height:1.15}h2{font-size:22px;margin:0}p{margin:8px 0 18px;color:#bec4ce;max-width:80ch}
  nav{display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:6px;margin:24px 0}
  nav a{background:#111d2d;border-top:2px solid #3d5668;padding:12px 10px;color:#eee7d8;text-decoration:none}nav a:hover,nav a:focus-visible{border-color:#ffbc57;background:#20364d}
  meter{display:block;width:100%;height:15px;margin:6px 0}meter::-webkit-meter-optimum-value{background:#6cddd3}b{color:#6cddd3;font-size:14px}
  article{display:none;scroll-margin:18px}article:target,main:not(:has(article:target)) article:first-of-type{display:block}
  .ledger{border-block:1px solid #385263;padding:16px 0}.ledger strong{color:#ffbc57;font:clamp(23px,4vw,36px) ui-monospace,monospace}
  table{width:100%;border-collapse:collapse;margin:12px 0 25px}th,td{border-bottom:1px solid #253445;text-align:left;vertical-align:top;padding:13px 8px}
  th{font-weight:600}td:last-child,th:last-child{text-align:right}td:last-child{color:#6cddd3;font-size:14px}td span{display:block;color:#aeb7c7;font-size:13px}
  summary{cursor:pointer;color:#ffbc57}footer{padding-top:22px}a:focus-visible{outline:2px solid #ffbc57}
  @media(max-width:680px){main{padding-top:18px}nav{grid-template-columns:repeat(2,minmax(0,1fr))}thead{display:none}tr{display:grid;grid-template-columns:1fr auto;border-bottom:1px solid #385263;padding:10px 0}td,th{border:0;padding:2px 0}td:first-of-type{grid-row:2;grid-column:1/-1;font-size:14px}td:last-child{grid-row:1;grid-column:2}}
  </style></head><body><main>
  <header>Dominion of the Edge / Operations <span>USD · UTC</span></header>
  <h1>Daily costs</h1><p>Estimated value of game usage at published rates, before shared allowances. This is a partial estimate, not your invoice. Select a day for its breakdown.</p>
  <small>${latest ? `Last infrastructure refresh: ${new Date(latest).toISOString().slice(0, 16).replace("T", " ")} UTC` : "Awaiting first infrastructure refresh"}</small>
  <nav aria-label="Daily estimates">${days.map((d) => html`<a href="#day-${d.day}">${d.day}<meter max="${high}" value="${d.total}" aria-label="Relative to the highest day"></meter><b>${subtotal(d)}</b><br>${d.collected_at ? "Snapshot" : "AI only"}</a>`)}</nav>
  ${days.map((d) => html`<article id="day-${d.day}">
    <div class="ledger"><h2>${d.day} · estimated subtotal</h2><strong>${subtotal(d)}</strong></div>
    <p>${d.collected_at ? `Usage snapshot: ${new Date(d.collected_at).toISOString().slice(0, 16).replace("T", " ")} UTC.` : "No infrastructure snapshot. Only the game's AI ledger is available."}
      ${d.rows.filter((r) => r.usd !== null).length} of ${d.rows.length} priced services have readings. Missing inputs are excluded.</p>
    <table><thead><tr><th>Service</th><th>Activity and coverage</th><th>Estimate</th></tr></thead><tbody>
    ${d.rows.map((r) => html`<tr><th scope="row">${r.name}</th><td>${r.usage}<span>${r.note}</span></td><td>${r.usd === null ? "Unknown" : money(r.usd)}</td></tr>`)}</tbody></table>
  </article>`)}
  <h2>Other services</h2><p>WebSockets, alarms and Agents SDK use the Workers and Durable Objects meters. Static asset requests, Turnstile challenges on the Free plan and core AI Gateway features have no separate usage charge here. Analytics Engine is currently unbilled. Access, WAF, Rate Limiting, Workers Logs and any plan fees are outside this subtotal.</p>
  <details><summary>How to read the numbers</summary><p>Rates checked December 2026. The estimate multiplies game usage by marginal Workers Paid prices without subtracting allowances. It approximates storage using peak bytes divided by the days in each month. Sampling, reporting delays, rounding and shared resources affect the comparison. A zero means zero in the available readings, not a guarantee of free service.</p>
  <p>Workers AI includes 10,000 neurons per day across the account. The game estimates neurons from model token counts. Its allowance caps calls, not dollars.</p></details>
  <footer>${local ? "Local snapshot · refresh with npm run costs" : html`<a href="/api/organiser">Organiser page</a>`}
  <a href="https://dash.cloudflare.com/?to=/:account/billing">Account billing</a><a href="https://developers.cloudflare.com/workers/platform/pricing/">Published rates</a></footer>
  </main></body></html>`;
}
