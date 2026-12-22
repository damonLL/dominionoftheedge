// Chapter 1: types shared by the match Durable Object and the browser.
//
// A match lives in one Durable Object. The browser never sends the game
// state; it sends only its own orders, over a WebSocket, and the Durable
// Object decides what happened.

import type { FactionId, GameState, Order, RoundReport, StarMap, Submissions } from "../engine";
import type { ServerTrace } from "./api";

/**
 * "local": one device holds every seat (pass and play, or sandbox).
 * "online": each commander joins from their own device with a join code.
 */
export type MatchMode = "local" | "online";
export type MatchStatus = "lobby" | "playing" | "finished";

export interface SeatView {
  faction: FactionId;
  commander: string;
  /** Someone has taken this seat. Always true in local matches. */
  claimed: boolean;
  /** At least one WebSocket for this seat is open right now. */
  connected: boolean;
  /** Orders are sealed for the current round. */
  locked: boolean;
  /** Chapter 2: a signed-in player holds this seat. */
  signedIn: boolean;
  /** The seat's result goes on the leaderboard: a signed-in player, in a match without AI seats. */
  ranked: boolean;
  /** Chapter 4: an AI commander holds this seat for the whole match. */
  ai: boolean;
  /** Chapter 4: the commander missed two deadlines in a row, so an AI commander gives their orders until they come back. */
  standIn: boolean;
  lastPlanner?: "ai" | "rules";
}

/** Chapter 4: one message on the match's comms channel. Every seat sees every message. */
export interface CommsMessage {
  faction: FactionId;
  text: string;
  round: number;
  at: number;
  /** Written by an AI commander. */
  ai?: boolean;
}

/** What one connection sees. Never includes another seat's sealed orders. */
export interface MatchView {
  expiresAt?: number | null;
  tournamentId?: string;
  code: string;
  mode: MatchMode;
  status: MatchStatus;
  state: GameState;
  seats: SeatView[];
  /** The factions this connection may give orders for. */
  you: FactionId[];
  /** Your own sealed orders this round, so a reload can show them. */
  yourOrders: Submissions;
  /** The most recent resolution, for the round report. */
  last: { report: RoundReport; previous: GameState } | null;
  /** Chapter 3: the round deadline, or null when rounds wait for every commander. */
  deadline: Deadline | null;
  /** Chapter 3: a replay of this finished match is stored in R2. */
  replay: boolean;
  /** Chapter 2: the result goes on the leaderboard. Chapter 4: never true for a match with AI seats. */
  ranked: boolean;
  /** Chapter 4: the comms channel, oldest first. */
  comms: CommsMessage[];
}

/** Chapter 3. `at` is when the current round resolves (ms since epoch), null until every seat is taken. */
export interface Deadline {
  minutes: number;
  at: number | null;
}

/** Public information about a match, for the join screen. No secrets. */
export interface LobbyView {
  tournamentId?: string;
  code: string;
  mode: MatchMode;
  status: MatchStatus;
  round: number;
  maxRounds: number;
  seats: { faction: FactionId; commander: string; claimed: boolean; signedIn: boolean; ranked: boolean; ai: boolean }[];
  /** Chapter 3: minutes each round lasts, or null for no deadline. */
  deadlineMinutes: number | null;
}

export interface CreateMatchRequest {
  turnstile?: string;
  mode: MatchMode;
  factions: FactionId[];
  maxRounds?: number;
  commanders: Partial<Record<FactionId, string>>;
  /** Online matches only: the seat the creator takes. */
  creatorFaction?: FactionId;
  /** Chapter 3, online matches only: how long each round lasts. Without it, rounds wait for everyone. */
  deadlineMinutes?: number;
  /** Chapter 4: seats taken by AI commanders. At least one seat stays with a person. */
  ai?: FactionId[];
}

export interface CreateMatchResponse {
  code: string;
  /** Shown once. The Durable Object only keeps a hash of it. */
  token: string;
  view: MatchView;
  trace: ServerTrace;
}

export interface LobbyResponse {
  lobby: LobbyView;
  trace: ServerTrace;
}

export interface JoinRequest {
  faction: FactionId;
  commander: string;
}

export interface JoinResponse {
  token: string;
  trace: ServerTrace;
}

/** Browser to Durable Object, over the WebSocket. */
export type ClientMessage =
  | { type: "lock"; submissions: Submissions }
  | { type: "unlock"; faction: FactionId }
  /** Chapter 4: post on the comms channel as one of your factions. */
  | { type: "say"; faction: FactionId; text: string };

/** Durable Object to browser, over the WebSocket. */
export type ServerMessage =
  | {
      type: "view";
      reason: ViewReason;
      view: MatchView;
      /** Welcome only: the map this match is played on. It can differ from the newest published map. */
      map?: StarMap;
      trace: ServerTrace;
    }
  | { type: "resolved"; view: MatchView; cause: ResolveCause; trace: ServerTrace }
  | { type: "error"; message: string; trace: ServerTrace };

/**
 * "email": a commander sealed their orders by replying to a turn report (Chapter 3).
 * "ai": an AI commander sealed its orders. "message": someone posted on the comms channel (Chapter 4).
 */
export type ViewReason = "welcome" | "joined" | "presence" | "locked" | "unlocked" | "email" | "ai" | "message";

/**
 * What made a round resolve: the last orders arriving, its deadline passing (an alarm),
 * the last orders arriving by email, or the last orders coming from an AI commander.
 */
export type ResolveCause = "orders" | "deadline" | "email" | "ai";

/** Chapter 3: the file stored in R2 when a match ends. Everything needed to replay it, and no tokens or player IDs. */
export interface Replay {
  format: "dominion-of-the-edge/replay";
  version: 1;
  code: string;
  mode: MatchMode;
  createdAt: number;
  finishedAt: number;
  deadlineMinutes: number | null;
  map: StarMap;
  /** Chapter 4: `ai` marks seats an AI commander held from the start. */
  seats: { faction: FactionId; commander: string; ai?: boolean }[];
  /** The board before round 1. Null for matches started before Chapter 3, which didn't keep it. */
  initial: GameState | null;
  /** Every round's orders and what happened. Matches started before Chapter 3 only have the last one. */
  rounds: RoundReport[];
  final: GameState;
}

export const MATCH_CODE = /^[A-HJ-NP-Z2-9]{6}$/;

export type { Order };
