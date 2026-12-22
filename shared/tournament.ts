import type { ServerTrace } from "./api";

export interface TournamentRules {
  size: 4 | 8;
  maxRounds: number;
  deadlineMinutes: number;
}

export interface Fixture {
  stage: number;
  slot: number;
  code: string;
  solar: number;
  cobalt: number;
  winner: number | null;
  draw: boolean;
}

export interface Tournament extends TournamentRules {
  cancelled: boolean;
  id: string;
  name: string;
  entrants: string[];
  yourSeed: number | null;
  games: Fixture[];
  champion: number | null;
}

export interface TournamentResponse {
  tournament: Tournament;
  trace: ServerTrace;
}

export interface TournamentList {
  tournaments: { id: string; name: string; size: number; entered: number; champion: number | null; cancelled: number }[];
  trace: ServerTrace;
}
