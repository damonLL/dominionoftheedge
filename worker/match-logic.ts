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
import type { CommsMessage, CreateMatchRequest, Deadline, LobbyView, MatchStatus, MatchView, SeatView } from "../shared/match";
import { fallbackOrders, type Briefing } from "./commander-logic";
import { cleanText } from "./text";
import type { TournamentRules } from "../shared/tournament";
import type { Entrant } from "./tournaments";
import { expiresAt, type Budget } from "./defence";

export interface SeatRecord {
  faction: FactionId;
  commander: string;
  claimed: boolean;
  /** Chapter 2: the signed-in player in this seat, or null for a guest. Missing in older records. */
  playerId?: string | null;
  /** Chapter 4: an AI commander holds this seat for the whole match. */
  ai?: boolean;
  /** Chapter 4: an AI commander gives this seat's orders until its commander comes back. */
  standIn?: boolean;
  /** Chapter 4: deadlines missed in a row. */
  misses?: number;
  lastPlanner?: "ai" | "rules";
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
  /** Chapter 4: the comms channel, oldest first, the last COMMS_KEEP messages. */
  comms?: CommsMessage[];
  /**
   * Chapter 4: when the object stops waiting for AI commanders this round and seals
   * the rules commander's orders for any that haven't answered. Null when none are pending.
   */
  aiDue?: number | null;
  tournament?: { id: string; stage: number; slot: number; notifyAt?: number };
  budget?: Budget;
  lobbyTicket?: string;
}

export interface MailToken {
  hash: string;
  faction: FactionId;
  round: number;
}

export class MatchError extends Error {
  override name = "MatchError";
}

/** Chapter 4: missing this many deadlines in a row hands the seat to an AI stand-in. */
export const STAND_IN_AFTER = 2;
/** Chapter 4: how long the object waits for an AI commander before sealing orders for it. */
export const AI_TIMEOUT_MS = 90_000;
/** Chapter 4: comms limits. */
export const COMMS_KEEP = 40;
export const COMMS_MAX_LENGTH = 200;
export const SAY_GAP_MS = 2_000;
export const SAY_PER_ROUND = 10;

const DEFAULT_COMMANDER: Record<FactionId, string> = {
  solar: "Director Vale",
  cobalt: "Admiral Rask",
  viridian: "Speaker Okoro",
  ultraviolet: "The Broker",
};

const cleanName = (name: string | undefined, faction: FactionId) =>
  cleanText(name ?? "", 24) || DEFAULT_COMMANDER[faction];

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
  // Chapter 4: AI seats are taken from the start. Someone has to play, so not every seat can be one.
  const ai = new Set(req.ai ?? []);
  if ([...ai].some((f) => !state.factions.includes(f))) throw new MatchError("An AI seat has to be one of the factions in play");
  if (creator && ai.has(creator)) throw new MatchError("Your own seat can't be an AI commander");
  if (state.factions.every((f) => ai.has(f))) throw new MatchError("Keep at least one seat for a person");
  // Only online seats belong to players. A local match is played on one device, so it isn't recorded.
  const mine = req.mode === "online" ? player : null;
  const seats: SeatRecord[] = state.factions.map((f) => ({
    faction: f,
    commander: cleanName(req.commanders[f] || (f === creator ? mine?.callsign : undefined), f),
    claimed: req.mode === "local" || f === creator || ai.has(f),
    playerId: f === creator ? (mine?.id ?? null) : null,
    ...(ai.has(f) ? { ai: true } : {}),
  }));
  // A local seat token commands every seat a person plays on this device.
  const humans = state.factions.filter((f) => !ai.has(f));
  const record: MatchRecord = {
    version: 1,
    code,
    mode: req.mode,
    createdAt: now,
    updatedAt: now,
    state,
    seats,
    tokens: [{ hash: tokenHash, factions: req.mode === "local" ? humans : [creator!] }],
    orders: {},
    last: null,
    map,
    recorded: false,
    // Only online matches have deadlines: in a local match everyone is at the same screen.
    deadline: req.mode === "online" && req.deadlineMinutes ? { minutes: req.deadlineMinutes, at: null } : null,
    origin,
    mail: [],
    archived: false,
    comms: [],
    aiDue: null,
  };
  // Chapter 4: with AI commanders in every other seat, an online match starts at once.
  return startRoundClock(record, now);
}

export interface Duel {
  id: string;
  stage: number;
  slot: number;
  code: string;
  map: StarMap;
  rules: TournamentRules & { origin: string };
  solar: Entrant;
  cobalt: Entrant;
}

/** Both places are reserved and the clock runs even if nobody opens the board. */
export function newDuel(input: Duel, now: number): MatchRecord {
  const { id, stage, slot, code, rules, map, solar, cobalt } = input;
  const match = newMatch(map, {
    mode: "online", factions: ["solar", "cobalt"], creatorFaction: "solar",
    commanders: { solar: solar.callsign, cobalt: cobalt.callsign },
    maxRounds: rules.maxRounds, deadlineMinutes: rules.deadlineMinutes,
  }, code, "", now, null, rules.origin);
  match.tournament = { id, stage, slot };
  match.tokens = [];
  match.seats = match.seats.map((s) => ({ ...s, claimed: true, playerId: s.faction === "solar" ? solar.id : cobalt.id }));
  return startRoundClock(match, now);
}

export function openDuel(m: MatchRecord, faction: FactionId, playerId: string | undefined, hash: string): MatchRecord {
  if (!m.tournament || !playerId || !m.seats.some((s) => s.faction === faction && s.playerId === playerId)) {
    throw new MatchError("Only the registered commander can take that seat");
  }
  const tokens = m.tokens.filter((t) => !t.factions.includes(faction));
  return { ...m, tokens: [...tokens, { hash, factions: [faction] }] };
}

// #region snippet:logic-deadline
/**
 * Chapter 3: starts the clock on the current round. Called when the last seat is
 * taken and after every resolution. The Durable Object sets its alarm to `deadline.at`.
 */
export function startRoundClock(m: MatchRecord, now: number): MatchRecord {
  const playing = statusOf(m) === "playing";
  // Chapter 4: AI commanders get AI_TIMEOUT_MS to answer before the object answers for them.
  const aiDue = playing && aiFactions(m).length > 0 ? now + AI_TIMEOUT_MS : null;
  if (!m.deadline) return { ...m, aiDue };
  return { ...m, aiDue, deadline: { ...m.deadline, at: playing ? now + m.deadline.minutes * 60_000 : null } };
}

/**
 * Chapter 3: the alarm fired. If this round's deadline has passed, resolve it with
 * the orders that are sealed. Fleets whose commanders sent nothing hold.
 * Chapter 4: a commander who misses STAND_IN_AFTER deadlines in a row gets an AI stand-in.
 */
export function resolveAtDeadline(map: StarMap, m: MatchRecord, now: number): { match: MatchRecord; missing: FactionId[]; standIns: FactionId[] } | null {
  if (statusOf(m) !== "playing" || !m.deadline?.at || now < m.deadline.at) return null;
  const missing = waitingOn(m);
  const standIns: FactionId[] = [];
  const seats = m.seats.map((s) => {
    if (s.ai || s.standIn || !missing.includes(s.faction)) return s;
    const misses = (s.misses ?? 0) + 1;
    if (misses < STAND_IN_AFTER) return { ...s, misses };
    standIns.push(s.faction);
    return { ...s, misses, standIn: true };
  });
  return { match: startRoundClock(resolve(map, { ...m, seats }, m.orders, now), now), missing, standIns };
}
// #endregion

/** Chapter 4: when the object next needs waking: the round's deadline or the AI timeout, whichever is first. */
export function wakeAt(m: MatchRecord): number | null {
  const times = [m.deadline?.at, m.aiDue, m.tournament?.notifyAt, expiresAt(m)].filter((t): t is number => typeof t === "number");
  return times.length ? Math.min(...times) : null;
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
  if (seat.ai) throw new MatchError("An AI commander holds that seat");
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

// --- Chapter 4: AI commanders -------------------------------------------------

/** Factions still in the game whose orders come from an AI commander, for the whole match or as a stand-in. */
export function aiFactions(m: MatchRecord): FactionId[] {
  const active = activeFactions(m.state);
  return m.seats.filter((s) => (s.ai || s.standIn) && active.includes(s.faction)).map((s) => s.faction);
}

/**
 * Only online matches between people count for the leaderboard. An AI seat from the
 * start makes a match unranked; a stand-in doesn't, because the seat is still a person's.
 */
export function isRanked(m: MatchRecord): boolean {
  return m.mode === "online" && !m.seats.some((s) => s.ai);
}

/** A person sealed or unsealed orders: their seat is theirs again. */
function reclaim(m: MatchRecord, factions: readonly FactionId[]): MatchRecord {
  if (!m.seats.some((s) => factions.includes(s.faction) && (s.standIn || s.misses))) return m;
  return { ...m, seats: m.seats.map((s) => (factions.includes(s.faction) && !s.ai ? { ...s, standIn: false, misses: 0 } : s)) };
}

/** No AI commander is pending any more, so the object doesn't need to wake for them. */
function settleAi(m: MatchRecord): MatchRecord {
  return m.aiDue && aiFactions(m).every((f) => m.orders[f]) ? { ...m, aiDue: null } : m;
}

// #region snippet:logic-ai-timeout
/**
 * Chapter 4: the alarm fired at `aiDue`. Any AI commander that hasn't answered gets
 * the rules commander's orders, so a model that's slow or down can't stall a round.
 */
export function sealForSilentCommanders(map: StarMap, m: MatchRecord, now: number): { match: MatchRecord; resolved: boolean; sealed: FactionId[] } | null {
  if (!m.aiDue || now < m.aiDue) return null;
  const cleared = { ...m, aiDue: null };
  if (statusOf(m) !== "playing") return { match: cleared, resolved: false, sealed: [] };
  const sealed = aiFactions(m).filter((f) => !m.orders[f]);
  if (sealed.length === 0) return { match: cleared, resolved: false, sealed };
  const submissions: Submissions = Object.fromEntries(sealed.map((f) => [f, fallbackOrders(map, m.state, f)]));
  const { match, resolved } = lockOrders(map, cleared, sealed, submissions, now, "ai", "rules");
  return { match, resolved, sealed };
}
// #endregion

/** Chapter 4: what an AI commander is told each round. Only what every player can see, never sealed orders. */
export function briefingFor(m: MatchRecord, faction: FactionId, map: StarMap): Briefing {
  const seat = m.seats.find((s) => s.faction === faction);
  return {
    code: m.code,
    faction,
    commander: seat?.commander ?? DEFAULT_COMMANDER[faction],
    others: m.seats.filter((s) => s.faction !== faction).map((s) => ({ faction: s.faction, commander: s.commander })),
    standIn: Boolean(seat?.standIn),
    round: m.state.round,
    map,
    state: m.state,
    last: m.last?.report ?? null,
    comms: m.comms ?? [],
  };
}

// #region snippet:logic-say
/**
 * Chapter 4: a message on the comms channel. People can post a few per round, a
 * couple of seconds apart; an AI commander posts at most one per round.
 */
export function postMessage(m: MatchRecord, allowed: readonly FactionId[], faction: FactionId, text: string, now: number, by: "player" | "ai" = "player"): MatchRecord {
  if (!allowed.includes(faction)) throw new MatchError(`You don't speak for the ${faction} faction`);
  if (statusOf(m) !== "playing") throw new MatchError("The comms channel opens when the match starts");
  const seat = m.seats.find((s) => s.faction === faction);
  if (by === "player" && seat?.ai) throw new MatchError("That seat belongs to an AI commander");
  const clean = cleanText(text, COMMS_MAX_LENGTH);
  if (!clean) throw new MatchError("Write something first");
  const comms = m.comms ?? [];
  const mine = comms.filter((c) => c.faction === faction && c.round === m.state.round && Boolean(c.ai) === (by === "ai"));
  if (by === "ai" && mine.length > 0) throw new MatchError("An AI commander posts once a round");
  if (by === "player" && mine.length >= SAY_PER_ROUND) throw new MatchError(`That's ${SAY_PER_ROUND} messages this round. Wait for the next one.`);
  if (by === "player" && now - (mine.at(-1)?.at ?? 0) < SAY_GAP_MS) throw new MatchError("Wait a moment between messages");
  const message: CommsMessage = { faction, text: clean, round: m.state.round, at: now, ...(by === "ai" ? { ai: true } : {}) };
  return { ...m, updatedAt: now, comms: [...comms, message].slice(-COMMS_KEEP) };
}
// #endregion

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
  // Chapter 4: who sent them. A person sealing orders takes their seat back from an AI stand-in.
  by: "player" | "ai" = "player",
  planner?: "ai" | "rules",
): { match: MatchRecord; resolved: boolean } {
  const status = statusOf(m);
  if (status === "lobby") throw new MatchError("Wait until every seat is taken");
  if (status === "finished") throw new MatchError("This match is over");

  const active = activeFactions(m.state);
  const ai = aiFactions(m);
  const orders = { ...m.orders };
  const factions = Object.keys(submissions) as FactionId[];
  for (const [faction, list] of Object.entries(submissions) as [FactionId, Submissions[FactionId]][]) {
    if (!allowed.includes(faction)) throw new MatchError(`You don't command the ${faction} fleets`);
    if (!active.includes(faction)) throw new MatchError(`The ${faction} faction is out of the game`);
    if (by === "ai" && !ai.includes(faction)) throw new MatchError(`The ${faction} commander is back, so the AI stand-in can't give orders`);
    // Keep only orders for this faction's own fleets. The engine ignores the rest anyway.
    orders[faction] = (list ?? []).filter((o) => m.state.fleets.some((f) => f.id === o.fleet && f.faction === faction));
  }

  const assigned = by === "player" ? reclaim(m, factions) : {
    ...m, seats: m.seats.map((s) => factions.includes(s.faction) ? { ...s, lastPlanner: planner } : s),
  };
  const next: MatchRecord = settleAi({ ...assigned, orders, updatedAt: now });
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
  if (statusOf(m) === "finished") return m;
  // Chapter 4: unsealing an AI stand-in's orders takes the seat back too.
  const mine = reclaim(m, [faction]);
  if (!mine.orders[faction]) return mine === m ? m : { ...mine, updatedAt: now };
  const orders = { ...mine.orders };
  delete orders[faction];
  return { ...mine, orders, updatedAt: now };
}
// #endregion

// #region snippet:logic-view
export function viewFor(m: MatchRecord, you: readonly FactionId[], connected: ReadonlySet<FactionId>): MatchView {
  const ranked = isRanked(m);
  const seats: SeatView[] = m.seats.map((s) => ({
    faction: s.faction,
    commander: s.commander,
    claimed: s.claimed,
    connected: connected.has(s.faction),
    locked: Boolean(m.orders[s.faction]),
    signedIn: Boolean(s.playerId),
    ranked: ranked && Boolean(s.playerId),
    ai: Boolean(s.ai),
    standIn: Boolean(s.standIn),
    lastPlanner: s.lastPlanner,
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
    ranked,
    comms: m.comms ?? [],
    tournamentId: m.tournament?.id,
    expiresAt: expiresAt(m),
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
    seats: m.seats.map(({ faction, commander, claimed, playerId, ai }) => ({
      faction,
      commander,
      claimed,
      signedIn: Boolean(playerId),
      ranked: isRanked(m) && Boolean(playerId),
      ai: Boolean(ai),
    })),
    deadlineMinutes: m.deadline?.minutes ?? null,
    tournamentId: m.tournament?.id,
  };
}
