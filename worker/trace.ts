// Collects what happened while handling one request, so the browser's
// "Under the hood" panel can show it. A new Tracer is created per request;
// never keep request data in module-level variables in a Worker, because
// one Worker instance serves many requests at once.

import type { ServerTrace, TraceStep } from "../shared/api";

export class Tracer {
  readonly #steps: TraceStep[] = [];
  readonly #colo: string | null;
  readonly #country: string | null;
  readonly #ray: string | null;

  /** Pass the incoming request, or null for work that didn't start with one (a WebSocket message). */
  constructor(request: Request | null) {
    const cf = request?.cf;
    this.#colo = typeof cf?.colo === "string" ? cf.colo : null;
    this.#country = typeof cf?.country === "string" ? cf.country : null;
    this.#ray = request?.headers.get("cf-ray") ?? null;
  }

  step(service: string, label: string, detail?: string): void {
    this.#steps.push({ service, label, detail });
  }

  /**
   * Runs `fn` and records how long it took.
   * Note: once deployed to Cloudflare, timers only advance after I/O (a
   * Spectre mitigation), so pure computation like the game engine reports
   * 0 ms. In local development timers run normally and show real numbers.
   */
  time<T>(service: string, label: string, fn: () => T, detail?: (result: T) => string): T {
    const start = performance.now();
    const result = fn();
    this.#steps.push({ service, label, ms: performance.now() - start, detail: detail?.(result) });
    return result;
  }

  /**
   * Like time(), for async work. Calls to a Durable Object are I/O, so unlike
   * pure computation they show real numbers in production too.
   */
  async timeAsync<T>(service: string, label: string, fn: () => Promise<T>, detail?: (result: T) => string): Promise<T> {
    const start = performance.now();
    const result = await fn();
    this.#steps.push({ service, label, ms: performance.now() - start, detail: detail?.(result) });
    return result;
  }

  /** Appends steps recorded somewhere else, such as inside a Durable Object. */
  add(steps: readonly TraceStep[]): void {
    this.#steps.push(...steps);
  }

  finish(): ServerTrace {
    return { colo: this.#colo, country: this.#country, ray: this.#ray, steps: [...this.#steps] };
  }
}
