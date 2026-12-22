import type { MatchRecord } from "./match-logic";
import { sha256 } from "./crypto";
import { SQL } from "./sql";

export const DAY = 86_400_000;
export const LOBBY_LIFETIME = 7 * DAY;
export const GUEST_COOKIE = "doe_guest";
export type Budget = { owner: string; guest: boolean };

// #region snippet:defence-expiry
export function expiresAt(m: MatchRecord): number | null {
  // Only ordinary matches created since Chapter 6 have a budget.
  if (!m.budget || m.tournament || m.state.status === "finished") return null;
  if (m.seats.some((s) => !s.claimed)) return m.createdAt + LOBBY_LIFETIME;
  return m.deadline ? null : m.updatedAt + 30 * DAY;
}
// #endregion

export async function reserveLobby(db: D1Database, owner: string, now: number) {
  const ticket = crypto.randomUUID();
  const [, reservation] = await db.batch([
    db.prepare(SQL.clearLobbies).bind(now),
    db.prepare(SQL.reserveLobby).bind(ticket, owner, now + LOBBY_LIFETIME, now, 8),
  ]);
  return reservation?.results.length ? ticket : null;
}

// #region snippet:defence-budget
export async function reserveTurn(env: Env, budget: Budget | undefined, code: string, day: string) {
  const limit = Number(env.AI_DAILY_TURNS);
  if (!Number.isSafeInteger(limit) || limit <= 0) return null;
  const game = await sha256(`${day}:game:${code}`);
  // Older matches and tournament stand-ins have a match budget only.
  const owner = budget ? await sha256(`${day}:owner:${budget.owner}`) : game;
  const allowance = budget?.guest ? 12 : 24;
  return env.DB.prepare(SQL.takeAiTurn).bind(day, limit, owner, allowance, game, 18).first<{ turns: number }>();
}
// #endregion

type GuardEvent = "match_created" | "api_busy" | "check_needed" | "check_passed" | "check_failed" | "lobbies_full"
  | "socket_busy" | "socket_full" | "lobby_expired" | "game_expired" | "ai_budget" | "ai_unavailable" | "registration_cancelled" | "policy_report";

// Operational events have a fixed vocabulary. Never add request fields, player keys or messages.
export function countGuard(env: Env, event: GuardEvent) {
  try {
    env.ORDERS.writeDataPoint({ indexes: ["defence"], blobs: ["guard", event], doubles: [1] });
  } catch {
    // Metrics must never change a decision or prevent a turn.
  }
}

export function sameOrigin(request: Request, requireOrigin = false) {
  const origin = request.headers.get("Origin");
  if (origin === null) return !requireOrigin;
  const url = new URL(request.url);
  if (url.protocol === "wss:") url.protocol = "https:";
  if (url.protocol === "ws:") url.protocol = "http:";
  return origin === url.origin;
}

// #region snippet:defence-socket
export interface MessageWindow { since: number; count: number }
export function messageWindow(previous: MessageWindow | undefined, now: number): MessageWindow | null {
  if (!previous || now - previous.since >= 10_000) return { since: now, count: 1 };
  return previous.count < 30 ? { since: previous.since, count: previous.count + 1 } : null;
}

export function socketToken(request: Request) {
  const [protocol, seat, extra] = (request.headers.get("Sec-WebSocket-Protocol") ?? "").split(",").map((s) => s.trim());
  if (protocol !== "doe.v1" || extra !== undefined || !seat || !/^seat\.[a-zA-Z0-9_-]{43}$/.test(seat)) return null;
  return seat.slice(5);
}
// #endregion
