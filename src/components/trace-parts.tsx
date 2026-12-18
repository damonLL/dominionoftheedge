// Pieces shared by the compact Signal log and the expanded "Under the hood" view.

import { LESSONS, type Hop, type Lesson } from "../lessons";
import type { TraceEntry } from "../trace";

export const SERVICE_CLASS: Record<string, string> = {
  Browser: "svc--browser",
  "Every player": "svc--browser",
  "Static Assets": "svc--assets",
  "Vite dev server": "svc--assets",
  Worker: "svc--worker",
  "Durable Object": "svc--do",
  Storage: "svc--storage",
  Engine: "svc--engine",
  D1: "svc--d1",
  KV: "svc--kv",
  Turnstile: "svc--turnstile",
  // Chapter 3
  Alarm: "svc--alarm",
  Queues: "svc--queues",
  "Email Routing": "svc--email",
  "Email Service": "svc--email",
  R2: "svc--r2",
  "Rate limit": "svc--limit",
  // Chapter 4
  "Agents SDK": "svc--agents",
  "Workers AI": "svc--ai",
  "AI Gateway": "svc--gateway",
  Workflows: "svc--agents",
  "Analytics Engine": "svc--ai",
  Access: "svc--gateway",
};

const BROWSER_STEP: Record<string, string> = {
  connect: "Opened a WebSocket to the match",
  lock: "Sent sealed orders on the WebSocket",
  unlock: "Sent an unlock on the WebSocket",
  resolved: "Received the round's result",
  update: "Received a message it didn't ask for",
  deadline: "Received the result of a round its deadline ended",
  email: "Heard that a commander sealed orders by email",
  ai: "Heard from an AI commander",
  say: "Sent a message on the comms channel",
  message: "Received a message on the comms channel",
};

/** Which lesson explains this entry. Match codes in paths become :code. */
export function lessonFor(entry: TraceEntry): Lesson | undefined {
  if (entry.method === "WS") return LESSONS[`WS ${entry.path}`];
  if (!entry.server && entry.steps.length > 0) return LESSONS.page;
  const path = entry.path.split("?")[0]!.replace(/^\/api\/matches\/[A-Za-z0-9]{6}/, "/api/matches/:code")
    .replace(/^\/api\/tournaments\/[a-f0-9-]+$/i, "/api/tournaments/:id");
  return LESSONS[`${entry.method} ${path}`];
}

/** The lesson's hops for this entry: an `ifUsed` hop is a plain stop only if the trace shows that service working. */
export function resolveHops(lesson: Lesson, entry: TraceEntry): Exclude<Hop, { ifUsed: true }>[] {
  const steps = entry.server ? entry.server.steps : entry.steps;
  return lesson.hops.map((h) =>
    typeof h === "string" || !h.ifUsed ? h : steps.some((s) => s.service === h.name) ? h.name : { name: h.name, skipped: h.skipped },
  );
}

const isWs = (entry: TraceEntry) => entry.method === "WS";
/** Pushed messages have no round trip to measure. */
export const isPush = (entry: TraceEntry) =>
  isWs(entry) &&
  (["update", "email", "ai", "message"].includes(entry.path) || ((entry.path === "resolved" || entry.path === "deadline") && !entry.sent));

export function timing(entry: TraceEntry): string {
  return isPush(entry) ? "push" : `${Math.round(entry.clientMs)} ms`;
}

export function whereItRan(entry: TraceEntry): string {
  const colo = entry.server?.colo;
  if (isWs(entry)) {
    return import.meta.env.DEV
      ? "Ran locally in workerd, which runs the match's Durable Object in the same process"
      : `Ran in the match's Durable Object. It lives in one data centre, usually near whoever created the match${colo ? `. You reached it through ${colo}` : ""}`;
  }
  if (!entry.server) {
    if (entry.error) return "The request failed before the Worker sent a trace";
    return import.meta.env.DEV ? "Served by Vite's dev server, standing in for Static Assets" : "Served by Workers Static Assets";
  }
  return import.meta.env.DEV
    ? `Ran locally in workerd, the open-source Workers runtime${colo ? `. request.cf is simulated from your nearest data centre (${colo})` : ""}`
    : `Ran in Cloudflare data centre ${colo ?? "unknown"}${entry.server.country ? ` · you're in ${entry.server.country}` : ""}`;
}

export function StatusPill({ entry }: { entry: TraceEntry }) {
  const ok = entry.status !== null && entry.status < 400;
  return (
    <span className={`tcard__status ${ok ? "" : "tcard__status--bad"}`}>
      <span aria-hidden="true">{ok ? "✓ " : "✕ "}</span>
      {entry.status ?? "ERR"}
    </span>
  );
}

/** The step list: the browser first, then everything the server recorded. */
export function Steps({ entry }: { entry: TraceEntry }) {
  const steps = entry.server ? entry.server.steps : entry.steps;
  const browser = isWs(entry)
    ? BROWSER_STEP[entry.path] ?? "WebSocket message"
    : entry.server || entry.error
      ? "fetch() sent the request"
      : "Loaded the page";
  return (
    <ol className="steps">
      <li className="step">
        <span className="svc svc--browser">Browser</span>
        <span className="step__label">{browser}</span>
        {!isPush(entry) && (
          <span className="step__ms">
            {Math.round(entry.clientMs)} ms {isWs(entry) ? "round trip" : "total"}
          </span>
        )}
      </li>
      {steps.map((s, i) => (
        <li key={i} className="step">
          <span className={`svc ${SERVICE_CLASS[s.service] ?? ""}`}>{s.service}</span>
          <span className="step__label">
            {s.label}
            {s.detail && <span className="step__detail">{s.detail}</span>}
          </span>
          {s.ms !== undefined && <span className="step__ms">{s.ms.toFixed(s.ms < 10 ? 2 : 0)} ms</span>}
        </li>
      ))}
    </ol>
  );
}

export const engineReadZero = (entry: TraceEntry) =>
  (entry.server ? entry.server.steps : entry.steps).some((s) => s.service === "Engine" && s.ms === 0);

/**
 * Makes a message readable: seat tokens are hidden, long lists and big
 * objects are cut down, and the shape stays the same as what was sent.
 */
export function formatPayload(value: unknown): string {
  return JSON.stringify(trim(value, 0), null, 2);
}

function trim(value: unknown, depth: number, key?: string): unknown {
  if (key === "token" && typeof value === "string") return "(hidden: only a hash is stored)";
  if (key === "turnstile" && typeof value === "string") return `(Turnstile token, ${value.length} characters, single use)`;
  if (typeof value === "string") return value.length > 90 ? `${value.slice(0, 87)}…` : value;
  if (Array.isArray(value)) {
    if (depth >= 4) return `[ ${value.length} items ]`;
    const shown = value.slice(0, 3).map((v) => trim(v, depth + 1));
    return value.length > 4 ? [...shown, `… ${value.length - 3} more`] : value.map((v) => trim(v, depth + 1));
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (depth >= 4) return `{ ${entries.length} fields }`;
    const out: Record<string, unknown> = {};
    for (const [k, v] of entries.slice(0, 8)) out[k] = trim(v, depth + 1, k);
    if (entries.length > 9) out["…"] = `${entries.length - 8} more fields`;
    else for (const [k, v] of entries.slice(8)) out[k] = trim(v, depth + 1, k);
    return out;
  }
  return value;
}
