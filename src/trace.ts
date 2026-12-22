// A tiny store for the "Under the hood" panel. Every request the browser
// makes is recorded here along with the trace the Worker sends back.

import { useSyncExternalStore } from "react";
import type { ServerTrace, TraceStep } from "../shared/api";

export interface TraceEntry {
  id: number;
  at: number;
  method: string;
  path: string;
  status: number | null;
  /** Round trip measured in the browser, including the network. */
  clientMs: number;
  server: ServerTrace | null;
  /** Steps recorded in the browser (used for static assets). */
  steps: TraceStep[];
  error?: string;
  /** What the browser sent and what came back, for the expanded view. */
  sent?: unknown;
  received?: unknown;
}

let entries: TraceEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

export function recordTrace(entry: Omit<TraceEntry, "id" | "at">): void {
  // Keep credentials and addresses out of the inspector's payload history.
  const scrub = (payload: unknown) => {
    if (!payload || typeof payload !== "object") return payload;
    const safe = { ...payload } as Record<string, unknown>;
    for (const key of ["token", "turnstile", "email", "address"]) {
      if (safe[key] != null) safe[key] = "(hidden)";
    }
    return safe;
  };
  entries = [{ ...entry, sent: scrub(entry.sent), received: scrub(entry.received), id: nextId++, at: Date.now() }, ...entries].slice(0, 40);
  for (const listener of listeners) listener();
}

export function useTraces(): TraceEntry[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => entries,
  );
}

/** Records how the page itself was delivered, using the browser's Navigation Timing API. */
export function recordPageLoad(): void {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  const resources = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
  const scripts = resources.filter((r) => r.initiatorType === "script" || r.name.endsWith(".js"));
  const styles = resources.filter((r) => r.initiatorType === "link" || r.name.endsWith(".css"));
  const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
  const transferred = [nav, ...resources].reduce((n, r) => n + (r?.transferSize ?? 0), 0);
  // In `npm run dev`, Vite serves the files. After deploy, Workers Static Assets does.
  const assets = import.meta.env.DEV ? "Vite dev server" : "Static Assets";

  recordTrace({
    method: "GET",
    path: location.pathname,
    status: nav?.responseStatus || 200,
    clientMs: nav ? nav.duration : 0,
    server: null,
    steps: [
      { service: assets, label: "Served index.html", detail: nav ? `${Math.round(nav.responseEnd - nav.requestStart)} ms to first byte and download` : undefined },
      { service: assets, label: `Served ${scripts.length} script and ${styles.length} stylesheet files`, detail: transferred ? `${kb(transferred)} over the network` : "from the browser cache" },
      { service: "Worker", label: "Did not run", detail: "asset requests skip worker/index.ts entirely" },
    ],
  });
}
