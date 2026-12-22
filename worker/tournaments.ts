import type { Fixture, Tournament, TournamentRules } from "../shared/tournament";
import { SQL } from "./sql";

export type Entrant = { seed: number; id: string | null; callsign: string };
type Details = TournamentRules & { id: string; name: string; origin: string; champion: number | null; cancelled: number };

export async function readBracket(env: Env, id: string) {
  const [details, entrants, games] = await env.DB.batch([
    env.DB.prepare(SQL.tournament).bind(id),
    env.DB.prepare(SQL.entrants).bind(id),
    env.DB.prepare(SQL.games).bind(id),
  ]);
  const rules = details!.results[0] as Details | undefined;
  if (!rules) return null;
  return { rules, entrants: entrants!.results as Entrant[], games: games!.results as (Omit<Fixture, "draw"> & { draw: number })[] };
}

export function publicBracket(data: NonNullable<Awaited<ReturnType<typeof readBracket>>>, playerId?: string): Tournament {
  const { rules, entrants, games } = data;
  return {
    id: rules.id, name: rules.name, size: rules.size, maxRounds: rules.maxRounds, cancelled: !!rules.cancelled,
    deadlineMinutes: rules.deadlineMinutes, champion: rules.champion,
    entrants: entrants.map((e) => e.callsign),
    yourSeed: entrants.find((e) => e.id === playerId)?.seed ?? null,
    games: games.map((g) => ({ ...g, draw: Boolean(g.draw) })),
  };
}
