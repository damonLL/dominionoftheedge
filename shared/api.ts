// Types shared by the Worker (worker/) and the browser (src/).

import type { Faction, FactionId, StarMap } from "../engine";

export interface TraceStep {
  service: string;
  label: string;
  detail?: string;
  ms?: number;
}

export interface ServerTrace {
  /** Cloudflare data centre that ran this request, e.g. "SJC". Simulated in local dev, null when no request started the work. */
  colo: string | null;
  country: string | null;
  /** Cloudflare Ray ID: the unique ID you'd search for in Workers Logs. */
  ray: string | null;
  steps: TraceStep[];
}

export interface MapResponse {
  map: StarMap;
  factions: Record<FactionId, Faction>;
  trace: ServerTrace;
}

export interface ApiError {
  error: string;
}

// --- Chapter 2: players, history and the leaderboard ------------------------

export interface Player {
  id: string;
  callsign: string;
}

export interface MeResponse {
  /** Null when this browser has no session cookie, or the session was ended. */
  player: Player | null;
  /** The public Turnstile site key for the sign-up form. Null when this server has no Turnstile keys, so sign-up is off. */
  turnstileSiteKey: string | null;
  /** Chapter 3: this server can send turn reports, because it has an email domain. */
  mail: boolean;
  /** Chapter 3: the signed-in player's email address, if they added one. */
  email: EmailStatus | null;
  trace: ServerTrace;
}

export interface SignUpRequest {
  callsign: string;
  /** The token the Turnstile widget produced in the browser. */
  turnstile: string;
}

export interface SignUpResponse {
  player: Player;
  trace: ServerTrace;
}

export interface SignOutResponse {
  trace: ServerTrace;
}

export interface LeaderboardRow {
  callsign: string;
  games: number;
  wins: number;
  draws: number;
}

export interface Leaderboard {
  rows: LeaderboardRow[];
  /** When the Durable Object last published it to KV (ms since epoch). Null if read straight from D1. */
  publishedAt: number | null;
}

export interface LeaderboardResponse {
  leaderboard: Leaderboard;
  /** "kv" when served from the published copy, "d1" when KV had nothing yet. */
  source: "kv" | "d1";
  trace: ServerTrace;
}

export type MatchResult = "win" | "draw" | "loss";

export interface HistoryEntry {
  code: string;
  mapId: string;
  rounds: number;
  finishedAt: number;
  faction: FactionId;
  result: MatchResult;
  worlds: number;
  others: { callsign: string; faction: FactionId; result: MatchResult }[];
}

export interface HistoryResponse {
  matches: HistoryEntry[];
  trace: ServerTrace;
}

// --- Chapter 3: email and your data --------------------------------------------

export interface EmailStatus {
  address: string;
  /** False until the link in the confirmation email is used. Nothing else is sent before that. */
  confirmed: boolean;
}

export interface SetEmailRequest {
  email: string;
}

export interface EmailResponse {
  email: EmailStatus | null;
  trace: ServerTrace;
}

export interface ConfirmEmailRequest {
  token: string;
}

export interface ConfirmEmailResponse {
  address: string;
  trace: ServerTrace;
}

export interface DoneResponse {
  trace: ServerTrace;
}
