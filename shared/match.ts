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
  /** Chapter 2: a signed-in player holds this seat, so the result counts for the leaderboard. */
  signedIn: boolean;
}

/** What one connection sees. Never includes another seat's sealed orders. */
export interface MatchView {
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
}

/** Public information about a match, for the join screen. No secrets. */
export interface LobbyView {
  code: string;
  mode: MatchMode;
  status: MatchStatus;
  round: number;
  maxRounds: number;
  seats: { faction: FactionId; commander: string; claimed: boolean; signedIn: boolean }[];
}

export interface CreateMatchRequest {
  mode: MatchMode;
  factions: FactionId[];
  maxRounds?: number;
  commanders: Partial<Record<FactionId, string>>;
  /** Online matches only: the seat the creator takes. */
  creatorFaction?: FactionId;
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
  | { type: "unlock"; faction: FactionId };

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
  | { type: "resolved"; view: MatchView; trace: ServerTrace }
  | { type: "error"; message: string; trace: ServerTrace };

export type ViewReason = "welcome" | "joined" | "presence" | "locked" | "unlocked";

export const MATCH_CODE = /^[A-HJ-NP-Z2-9]{6}$/;

export type { Order };
