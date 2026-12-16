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
import type { CreateMatchRequest, Deadline, LobbyView, MatchStatus, MatchView, SeatView } from "../shared/match";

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
  /** Chapter 3: the round deadline. Missing or null means rounds wait for every commander. */
  deadline?: Deadline | null;
  /** Chapter 3: the site the match was created on, for links in emails. */
  origin?: string;
  /**
   * Chapter 3: hashes of the reply addresses in this round's and last round's turn reports.
   * A reply to one of these seals orders for that seat. Older ones are dropped.
   */
  mail?: MailToken[];
  /** Chapter 3: the replay is stored in R2. Lets the object retry if the write failed. */
  archived?: boolean;
}

export interface MailToken {
  hash: string;
  faction: FactionId;
  round: number;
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
  origin?: string,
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
    // Only online matches have deadlines: in a local match everyone is at the same screen.
    deadline: req.mode === "online" && req.deadlineMinutes ? { minutes: req.deadlineMinutes, at: null } : null,
    origin,
    mail: [],
    archived: false,
  };
}

// #region snippet:logic-deadline
/**
 * Chapter 3: starts the clock on the current round. Called when the last seat is
 * taken and after every resolution. The Durable Object sets its alarm to `deadline.at`.
 */
export function startRoundClock(m: MatchRecord, now: number): MatchRecord {
  if (!m.deadline) return m;
  const at = statusOf(m) === "playing" ? now + m.deadline.minutes * 60_000 : null;
  return { ...m, deadline: { ...m.deadline, at } };
}

/**
 * Chapter 3: the alarm fired. If this round's deadline has passed, resolve it with
 * the orders that are sealed. Fleets whose commanders sent nothing hold.
 */
export function resolveAtDeadline(map: StarMap, m: MatchRecord, now: number): { match: MatchRecord; missing: FactionId[] } | null {
  if (statusOf(m) !== "playing" || !m.deadline?.at || now < m.deadline.at) return null;
  const missing = waitingOn(m);
  return { match: startRoundClock(resolve(map, m, m.orders, now), now), missing };
}
// #endregion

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
  const next: MatchRecord = {
    ...m,
    updatedAt: now,
    seats: m.seats.map((s) =>
      s.faction === faction
        ? { ...s, claimed: true, commander: cleanName(commander || player?.callsign, faction), playerId: player?.id ?? null }
        : s,
    ),
    tokens: [...m.tokens, { hash: tokenHash, factions: [faction] }],
  };
  // Chapter 3: taking the last seat starts the match, and the first round's clock with it.
  return startRoundClock(next, now);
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
  // Chapter 3: a new round starts a new deadline.
  return { match: startRoundClock(resolve(map, next, orders, now), now), resolved: true };
}
// #endregion

/** Runs the engine on the sealed orders and moves the match to the next round. */
function resolve(map: StarMap, m: MatchRecord, orders: Submissions, now: number): MatchRecord {
  try {
    const result = resolveRound(map, m.state, orders);
    return { ...m, updatedAt: now, state: result.state, orders: {}, last: { report: result.report, previous: m.state } };
  } catch (err) {
    if (err instanceof EngineError) throw new MatchError(err.message);
    throw err;
  }
}

/**
 * Chapter 3: the seats that get a turn report this round. Only matches with a deadline
 * are played by mail, and only signed-in commanders can have an email address.
 * When the match is over, everyone gets the final report, eliminated or not.
 */
export function reportSeats(m: MatchRecord): { faction: FactionId; playerId: string }[] {
  if (m.mode !== "online" || !m.deadline || statusOf(m) === "lobby") return [];
  const active = m.state.status === "finished" ? m.state.factions : activeFactions(m.state);
  return m.seats.flatMap((s) => (s.playerId && active.includes(s.faction) ? [{ faction: s.faction, playerId: s.playerId }] : []));
}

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
  return {
    code: m.code,
    mode: m.mode,
    status: statusOf(m),
    state: m.state,
    seats,
    you: [...you],
    yourOrders,
    last: m.last,
    deadline: m.deadline ?? null,
    replay: Boolean(m.archived),
  };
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
    deadlineMinutes: m.deadline?.minutes ?? null,
  };
}
