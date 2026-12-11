// The rules of a match: seats, sealed orders and when a round resolves.
//
// Pure functions over a plain record, with no Cloudflare APIs, so they run
// in ordinary unit tests. The Durable Object in match.ts loads the record,
// calls these, saves the result and talks to the WebSockets.

import {
  EngineError,
  activeFactions,
  createGame,
  resolveRound,
  type FactionId,
  type GameState,
  type RoundReport,
  type StarMap,
  type Submissions,
} from "../engine";
import type { CreateMatchRequest, LobbyView, MatchStatus, MatchView, SeatView } from "../shared/match";

export interface SeatRecord {
  faction: FactionId;
  commander: string;
  claimed: boolean;
  /** Chapter 2: the signed-in player in this seat, or null for a guest. Missing in older records. */
  playerId?: string | null;
}

export interface MatchRecord {
  version: 1;
  code: string;
  mode: CreateMatchRequest["mode"];
  createdAt: number;
  updatedAt: number;
  state: GameState;
  seats: SeatRecord[];
  /** SHA-256 hashes of seat tokens and the factions each one controls. Never the tokens themselves. */
  tokens: { hash: string; factions: FactionId[] }[];
  /** Sealed orders for the current round. */
  orders: Submissions;
  last: { report: RoundReport; previous: GameState } | null;
  /**
   * Chapter 2: the map this match is played on, copied when it was created, so
   * publishing a new version of a map never changes a match in progress.
   * Missing in matches created before Chapter 2; those use the bundled map.
   */
  map?: StarMap;
  /** Chapter 2: the result is stored in D1. Lets the object retry if the write failed. */
  recorded?: boolean;
}

export class MatchError extends Error {
  override name = "MatchError";
}

const DEFAULT_COMMANDER: Record<FactionId, string> = {
  solar: "Director Vale",
  cobalt: "Admiral Rask",
  viridian: "Speaker Okoro",
  ultraviolet: "The Broker",
};

const cleanName = (name: string | undefined, faction: FactionId) =>
  name?.replace(/\s+/g, " ").trim().slice(0, 24) || DEFAULT_COMMANDER[faction];

export function newMatch(
  map: StarMap,
  req: CreateMatchRequest,
  code: string,
  tokenHash: string,
  now: number,
  player: { id: string; callsign: string } | null = null,
): MatchRecord {
  const state = createGame(map, { factions: req.factions, maxRounds: req.maxRounds });
  const creator = req.mode === "online" ? req.creatorFaction : undefined;
  if (req.mode === "online" && (!creator || !state.factions.includes(creator))) {
    throw new MatchError("Pick which of the factions in this match is yours");
  }
  // Only online seats belong to players. A local match is played on one device, so it isn't recorded.
  const mine = req.mode === "online" ? player : null;
  const seats = state.factions.map((f) => ({
    faction: f,
    commander: cleanName(req.commanders[f] || (f === creator ? mine?.callsign : undefined), f),
    claimed: req.mode === "local" || f === creator,
    playerId: f === creator ? (mine?.id ?? null) : null,
  }));
  return {
    version: 1,
    code,
    mode: req.mode,
    createdAt: now,
    updatedAt: now,
    state,
    seats,
    tokens: [{ hash: tokenHash, factions: req.mode === "local" ? [...state.factions] : [creator!] }],
    orders: {},
    last: null,
    map,
    recorded: false,
  };
}

export function statusOf(m: MatchRecord): MatchStatus {
  if (m.state.status === "finished") return "finished";
  return m.seats.every((s) => s.claimed) ? "playing" : "lobby";
}

export function factionsFor(m: MatchRecord, tokenHash: string): FactionId[] {
  return m.tokens.find((t) => t.hash === tokenHash)?.factions ?? [];
}

export function claimSeat(
  m: MatchRecord,
  faction: FactionId,
  commander: string,
  tokenHash: string,
  now: number,
  player: { id: string; callsign: string } | null = null,
): MatchRecord {
  if (m.mode !== "online") throw new MatchError("This match is played on one device; there are no seats to join");
  const seat = m.seats.find((s) => s.faction === faction);
  if (!seat) throw new MatchError("That faction isn't in this match");
  if (seat.claimed) throw new MatchError("Someone already took that seat");
  // One seat per player, so nobody can play both sides to collect leaderboard wins.
  if (player && m.seats.some((s) => s.playerId === player.id)) throw new MatchError("You already command a seat in this match");
  return {
    ...m,
    updatedAt: now,
    seats: m.seats.map((s) =>
      s.faction === faction
        ? { ...s, claimed: true, commander: cleanName(commander || player?.callsign, faction), playerId: player?.id ?? null }
        : s,
    ),
    tokens: [...m.tokens, { hash: tokenHash, factions: [faction] }],
  };
}

/** Factions still in the game whose orders aren't sealed yet. */
export function waitingOn(m: MatchRecord): FactionId[] {
  return activeFactions(m.state).filter((f) => !m.orders[f]);
}

/**
 * Seals orders for one or more factions. When the last active faction seals,
 * the round resolves with the same engine the browser uses for previews.
 */
// #region snippet:logic-lock
export function lockOrders(
  map: StarMap,
  m: MatchRecord,
  allowed: readonly FactionId[],
  submissions: Submissions,
  now: number,
): { match: MatchRecord; resolved: boolean } {
  const status = statusOf(m);
  if (status === "lobby") throw new MatchError("Wait until every seat is taken");
  if (status === "finished") throw new MatchError("This match is over");

  const active = activeFactions(m.state);
  const orders = { ...m.orders };
  for (const [faction, list] of Object.entries(submissions) as [FactionId, Submissions[FactionId]][]) {
    if (!allowed.includes(faction)) throw new MatchError(`You don't command the ${faction} fleets`);
    if (!active.includes(faction)) throw new MatchError(`The ${faction} faction is out of the game`);
    // Keep only orders for this faction's own fleets. The engine ignores the rest anyway.
    orders[faction] = (list ?? []).filter((o) => m.state.fleets.some((f) => f.id === o.fleet && f.faction === faction));
  }

  const next: MatchRecord = { ...m, orders, updatedAt: now };
  if (waitingOn(next).length > 0) return { match: next, resolved: false };

  try {
    const result = resolveRound(map, m.state, orders);
    return {
      match: { ...next, state: result.state, orders: {}, last: { report: result.report, previous: m.state } },
      resolved: true,
    };
  } catch (err) {
    if (err instanceof EngineError) throw new MatchError(err.message);
    throw err;
  }
}
// #endregion

// #region snippet:logic-unlock
export function unlockOrders(m: MatchRecord, allowed: readonly FactionId[], faction: FactionId, now: number): MatchRecord {
  if (!allowed.includes(faction)) throw new MatchError(`You don't command the ${faction} fleets`);
  if (!m.orders[faction]) return m;
  const orders = { ...m.orders };
  delete orders[faction];
  return { ...m, orders, updatedAt: now };
}
// #endregion

// #region snippet:logic-view
export function viewFor(m: MatchRecord, you: readonly FactionId[], connected: ReadonlySet<FactionId>): MatchView {
  const seats: SeatView[] = m.seats.map((s) => ({
    faction: s.faction,
    commander: s.commander,
    claimed: s.claimed,
    connected: connected.has(s.faction),
    locked: Boolean(m.orders[s.faction]),
    signedIn: Boolean(s.playerId),
  }));
  const yourOrders: Submissions = {};
  for (const f of you) if (m.orders[f]) yourOrders[f] = m.orders[f];
  return { code: m.code, mode: m.mode, status: statusOf(m), state: m.state, seats, you: [...you], yourOrders, last: m.last };
}
// #endregion

export function lobbyView(m: MatchRecord): LobbyView {
  return {
    code: m.code,
    mode: m.mode,
    status: statusOf(m),
    round: m.state.round,
    maxRounds: m.state.maxRounds,
    seats: m.seats.map(({ faction, commander, claimed, playerId }) => ({ faction, commander, claimed, signedIn: Boolean(playerId) })),
  };
}
