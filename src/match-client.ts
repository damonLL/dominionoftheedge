// The browser's side of a match: one WebSocket to the match's Durable Object.
//
// The client never holds the real game. It keeps the latest view the Durable
// Object sent, sends sealed orders, and reconnects with its seat token if the
// connection drops. Every message is recorded for the Signal log.

import { useSyncExternalStore } from "react";
import type { FactionId, StarMap, Submissions } from "../engine";
import type { ClientMessage, MatchView, ResolveCause, ServerMessage } from "../shared/match";
import { recordTrace } from "./trace";

export type Connection = "connecting" | "open" | "reconnecting" | "closed";

interface Snapshot {
  view: MatchView | null;
  /** The map this match is played on, from the welcome message. */
  map: StarMap | null;
  connection: Connection;
  error: string | null;
}

export class MatchClient {
  readonly code: string;
  readonly #token: string;
  #ws: WebSocket | null = null;
  #snapshot: Snapshot = { view: null, map: null, connection: "connecting", error: null };
  #listeners = new Set<() => void>();
  #resolvedListeners = new Set<(view: MatchView, cause: ResolveCause) => void>();
  #retries = 0;
  #closed = false;
  #retryTimer: number | undefined;
  /** What we last sent and when, so the Signal log can show the round trip. */
  #pending: { label: string; at: number; message: ClientMessage } | null = null;
  #openedAt = 0;

  constructor(code: string, token: string) {
    this.code = code;
    this.#token = token;
    this.#connect();
  }

  get snapshot(): Snapshot {
    return this.#snapshot;
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Called once each time a round resolves, with the new view and what made it resolve. */
  onResolved(listener: (view: MatchView, cause: ResolveCause) => void): () => void {
    this.#resolvedListeners.add(listener);
    return () => this.#resolvedListeners.delete(listener);
  }

  // #region snippet:client-send
  lock(submissions: Submissions): void {
    this.#send({ type: "lock", submissions }, "lock");
  }
  // #endregion

  unlock(faction: FactionId): void {
    this.#send({ type: "unlock", faction }, "unlock");
  }

  /** Chapter 4: post on the match's comms channel. */
  say(faction: FactionId, text: string): void {
    this.#send({ type: "say", faction, text }, "say");
  }

  close(): void {
    this.#closed = true;
    window.clearTimeout(this.#retryTimer);
    this.#ws?.close(1000, "left the match");
    this.#set({ connection: "closed" });
  }

  // #region snippet:client-connect
  #connect(): void {
    const scheme = location.protocol === "https:" ? "wss:" : "ws:";
    const url = `${scheme}//${location.host}/api/matches/${this.code}/socket`;
    const ws = new WebSocket(url, ["doe.v1", `seat.${this.#token}`]);
    this.#ws = ws;
    this.#openedAt = performance.now();

    ws.addEventListener("open", () => {
      this.#retries = 0;
      this.#set({ connection: "open", error: null });
    });
    ws.addEventListener("message", (event) => this.#receive(JSON.parse(String(event.data)) as ServerMessage));
    ws.addEventListener("close", (event) => {
      if (this.#closed) return;
      if (event.code === 4001) return this.#set({ connection: "closed", error: "This inactive match expired.", view: null });
      // If we never got in after a few tries, the seat token is probably wrong. Otherwise keep retrying.
      if (this.#retries >= 5 || (!this.#snapshot.view && this.#retries >= 2)) {
        return this.#set({ connection: "closed", error: "Couldn't connect. Close any extra match tabs and reload, or check whether the match expired." });
      }
      const delay = event.code === 4013 ? 11_000 : Math.min(10_000, 500 * 2 ** this.#retries++);
      this.#set({ connection: "reconnecting", error: event.reason || null });
      this.#retryTimer = window.setTimeout(() => this.#connect(), delay);
    });
  }
  // #endregion

  #receive(msg: ServerMessage): void {
    const now = performance.now();
    // Which reply answers what we sent: a sealed or unsealed view, a posted message, or an error.
    const answers: Record<string, string[]> = { lock: ["locked"], unlock: ["unlocked"], say: ["message"] };
    const pending = this.#pending;
    const replyToUs =
      pending !== null &&
      (msg.type === "error" || (msg.type === "resolved" && pending.label === "lock") || (msg.type === "view" && (answers[pending.label] ?? []).includes(msg.reason)));

    // Name each Signal log entry after what caused it, and time it from when that started.
    // Chapter 3: a round resolved by its alarm is "deadline", and orders that came by email are "email".
    // Chapter 4: orders from an AI commander are "ai", and comms messages are "message".
    const pushed: Partial<Record<string, string>> = { email: "email", ai: "ai", message: "message" };
    let label =
      msg.type === "resolved"
        ? msg.cause === "deadline"
          ? "deadline"
          : msg.cause === "ai"
            ? "ai"
            : "resolved"
        : msg.type === "view"
          ? (pushed[msg.reason] ?? "update")
          : "update";
    let started = now;
    let sent: unknown;
    if (msg.type === "view" && msg.reason === "welcome") {
      label = "connect";
      started = this.#openedAt;
      sent = { request: `GET /api/matches/${this.code}/socket`, headers: { Upgrade: "websocket" } };
    } else if (replyToUs) {
      if (msg.type !== "resolved") label = this.#pending!.label;
      started = this.#pending!.at;
      sent = this.#pending!.message;
      this.#pending = null;
    }

    recordTrace({
      method: "WS",
      path: label,
      status: msg.type === "error" ? null : label === "connect" ? 101 : 200,
      clientMs: now - started,
      server: msg.trace,
      steps: [],
      error: msg.type === "error" ? msg.message : undefined,
      sent,
      // The trace is shown separately, so leave it out of the message body.
      received: { ...msg, trace: undefined },
    });

    if (msg.type === "error") return this.#set({ error: msg.message });
    this.#set({ view: msg.view, error: null, ...(msg.type === "view" && msg.map ? { map: msg.map } : {}) });
    if (msg.type === "resolved") for (const l of this.#resolvedListeners) l(msg.view, msg.cause);
  }

  // #region snippet:client-transmit
  #send(message: ClientMessage, label: string): void {
    if (this.#ws?.readyState !== WebSocket.OPEN) {
      return this.#set({ error: "Not connected to the match yet. Reconnecting…" });
    }
    this.#pending = { label, at: performance.now(), message };
    this.#ws.send(JSON.stringify(message));
  }
  // #endregion

  #set(patch: Partial<Snapshot>): void {
    this.#snapshot = { ...this.#snapshot, ...patch };
    for (const l of this.#listeners) l();
  }
}

export function useMatch(client: MatchClient): Snapshot {
  return useSyncExternalStore(client.subscribe, () => client.snapshot);
}
