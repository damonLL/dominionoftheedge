// D1 is SQLite, so the migrations and the exact statements in worker/sql.ts
// can be checked against Node's built-in SQLite without Cloudflare at all.

import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import { SQL } from "../../worker/sql";

let db: DatabaseSync;

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  // D1 always enforces foreign keys; plain SQLite has them off by default.
  db.exec("PRAGMA foreign_keys = ON");
  for (const file of readdirSync("migrations").sort()) db.exec(readFileSync(`migrations/${file}`, "utf8"));
});

const run = (sql: string, ...params: (string | number)[]) => db.prepare(sql).run(...params);
const all = (sql: string, ...params: (string | number)[]) => db.prepare(sql).all(...params).map((r) => ({ ...r }));

function player(id: string, callsign: string) {
  run(SQL.insertPlayer, id, callsign, callsign.toLowerCase(), 1);
}

function finished(code: string, at: number, results: [string, string, "win" | "draw" | "loss"][]) {
  run(SQL.insertMatch, code, "the-rim", 12, at);
  for (const [playerId, faction, result] of results) run(SQL.insertMatchPlayer, code, playerId, faction, result, 5);
}

describe("D1 schema and queries", () => {
  it("caps the field, preserves seeding after deletion and publishes one result per match", () => {
    run(SQL.createTournament, "cup", "Rim Cup", 4, 2, 5, "https://game.example", 1);
    for (const id of ["A", "B", "C", "D", "E"]) {
      player(id, id);
      run(SQL.enterTournament, "cup", id);
      run(SQL.enterTournament, "cup", id);
    }
    expect(all(SQL.tournaments)[0]?.entered).toBe(4);
    expect(all(SQL.entrants, "cup").map((e) => e.id)).toEqual(["A", "B", "C", "D"]);
    run(SQL.fixture, "cup", 1, 1, "ABC234", 1, 4);
    run(SQL.advance, "ABC234", 4, 0);
    run(SQL.advance, "ABC234", 1, 1);
    run("DELETE FROM players WHERE id = ?1", "D");
    expect(all(SQL.entrants, "cup")[3]).toEqual({ seed: 4, id: null, callsign: "Former player" });
    expect(all(SQL.games, "cup")[0]).toMatchObject({ winner: 4, draw: 0 });
  });

  it("refuses a second callsign that differs only in case", () => {
    player("p1", "Nova");
    expect(() => player("p2", "NOVA")).toThrow(/UNIQUE constraint failed: players.callsign_key/);
  });

  it("finds the player for a session hash, and nothing once it's deleted", () => {
    player("p1", "Nova");
    run(SQL.insertSession, "hash-1", "p1", 1);
    expect(db.prepare(SQL.playerBySession).get("hash-1", 0)).toEqual({ id: "p1", callsign: "Nova" });
    expect(db.prepare(SQL.playerBySession).get("hash-1", 1)).toBeUndefined();
    run(SQL.deleteSession, "hash-1");
    expect(db.prepare(SQL.playerBySession).get("hash-1", 0)).toBeUndefined();
  });

  it("won't store a session for a player who doesn't exist", () => {
    expect(() => run(SQL.insertSession, "hash-1", "ghost", 1)).toThrow(/FOREIGN KEY/);
  });

  it("records a result once, however many times it's retried", () => {
    player("p1", "Nova");
    player("p2", "Kite");
    finished("ABC234", 10, [["p1", "solar", "win"], ["p2", "cobalt", "loss"]]);
    finished("ABC234", 99, [["p1", "solar", "loss"], ["p2", "cobalt", "win"]]);
    expect(all("SELECT finished_at FROM matches")).toEqual([{ finished_at: 10 }]);
    expect(all("SELECT player_id, result FROM match_players ORDER BY player_id")).toEqual([
      { player_id: "p1", result: "win" },
      { player_id: "p2", result: "loss" },
    ]);
  });

  it("rejects a result that isn't win, draw or loss", () => {
    player("p1", "Nova");
    run(SQL.insertMatch, "ABC234", "the-rim", 12, 1);
    expect(() => run(SQL.insertMatchPlayer, "ABC234", "p1", "solar", "victory", 5)).toThrow(/CHECK constraint/);
  });

  it("ranks the leaderboard by wins, then draws, then fewest games", () => {
    player("p1", "Nova");
    player("p2", "Kite");
    player("p3", "Ash");
    finished("AAAAAA", 1, [["p1", "solar", "win"], ["p2", "cobalt", "loss"]]);
    finished("BBBBBB", 2, [["p2", "solar", "win"], ["p3", "cobalt", "loss"]]);
    finished("CCCCCC", 3, [["p1", "solar", "draw"], ["p3", "cobalt", "draw"]]);
    expect(all(SQL.leaderboard)).toEqual([
      { callsign: "Nova", games: 2, wins: 1, draws: 1 },
      { callsign: "Kite", games: 2, wins: 1, draws: 0 },
      { callsign: "Ash", games: 2, wins: 0, draws: 1 },
    ]);
  });

  it("lists a player's matches newest first, with the other commanders", () => {
    player("p1", "Nova");
    player("p2", "Kite");
    finished("AAAAAA", 1, [["p1", "solar", "win"], ["p2", "cobalt", "loss"]]);
    finished("BBBBBB", 2, [["p1", "viridian", "loss"], ["p2", "ultraviolet", "win"]]);
    const rows = all(SQL.history, "p1");
    expect(rows.map((r) => r.code)).toEqual(["BBBBBB", "AAAAAA"]);
    expect(JSON.parse(rows[0]!.others as string)).toEqual([{ callsign: "Kite", faction: "ultraviolet", result: "win" }]);
  });
});

describe("Chapter 3: email addresses and deleting a player", () => {
  const COOLDOWN = 600;
  // setEmail's ?6 is "now minus the cooldown": the update only happens if the last email went out before it.
  const setEmail = (id: string, address: string, hash: string, now: number, unsub = `u-${hash}`) =>
    run(SQL.setEmail, id, address, hash, now, unsub, now - COOLDOWN).changes;

  it("saves an address unconfirmed, and confirms it once with the link's hash", () => {
    player("p1", "Nova");
    expect(setEmail("p1", "nova@example.test", "h1", 1000)).toBe(1);
    expect(db.prepare(SQL.emailStatus).get("p1")).toEqual({ address: "nova@example.test", confirmedAt: null, sentAt: 1000 });
    expect(db.prepare(SQL.deliverableEmail).get("p1")).toBeUndefined();

    expect(db.prepare(SQL.confirmEmail).get("h1", 1100, 0)).toEqual({ address: "nova@example.test" });
    expect(db.prepare(SQL.deliverableEmail).get("p1")).toEqual({ address: "nova@example.test", unsubscribeToken: "u-h1" });
    // The hash is cleared, so the same link can't be used again.
    expect(db.prepare(SQL.confirmEmail).get("h1", 1200, 0)).toBeUndefined();
  });

  it("won't confirm with a link older than its time limit", () => {
    player("p1", "Nova");
    setEmail("p1", "nova@example.test", "h1", 1000);
    // ?3 is "now minus a day": links sent at or before it have expired.
    expect(db.prepare(SQL.confirmEmail).get("h1", 5000, 1000)).toBeUndefined();
  });

  it("allows one confirmation email per cooldown, and a new address starts unconfirmed", () => {
    player("p1", "Nova");
    setEmail("p1", "nova@example.test", "h1", 1000);
    db.prepare(SQL.confirmEmail).get("h1", 1100, 0);
    expect(setEmail("p1", "other@example.test", "h2", 1000 + COOLDOWN - 1)).toBe(0);
    expect(db.prepare(SQL.emailStatus).get("p1")).toMatchObject({ address: "nova@example.test" });
    expect(setEmail("p1", "other@example.test", "h2", 1000 + COOLDOWN)).toBe(1);
    expect(db.prepare(SQL.emailStatus).get("p1")).toEqual({ address: "other@example.test", confirmedAt: null, sentAt: 1600 });
  });

  it("only accepts orders from the confirmed address", () => {
    player("p1", "Nova");
    setEmail("p1", "nova@example.test", "h1", 1000);
    expect(db.prepare(SQL.confirmedSender).get("p1", "nova@example.test")).toBeUndefined();
    db.prepare(SQL.confirmEmail).get("h1", 1100, 0);
    expect(db.prepare(SQL.confirmedSender).get("p1", "nova@example.test")).toEqual({ ok: 1 });
    expect(db.prepare(SQL.confirmedSender).get("p1", "someone@example.test")).toBeUndefined();
  });

  it("removes the address with its unsubscribe token, once", () => {
    player("p1", "Nova");
    setEmail("p1", "nova@example.test", "h1", 1000, "stop-me");
    expect(db.prepare(SQL.unsubscribe).get("stop-me")).toEqual({ player_id: "p1" });
    expect(db.prepare(SQL.unsubscribe).get("stop-me")).toBeUndefined();
    expect(db.prepare(SQL.emailStatus).get("p1")).toBeUndefined();
  });

  it("deletes a player with their results, sessions and address, and leaves everyone else's", () => {
    player("p1", "Nova");
    player("p2", "Kite");
    run(SQL.insertSession, "hash-1", "p1", 1);
    setEmail("p1", "nova@example.test", "h1", 1000);
    finished("AAAAAA", 1, [["p1", "solar", "win"], ["p2", "cobalt", "loss"]]);
    // Results don't cascade, so deleting the player alone fails, which is why both run in one batch.
    expect(() => run(SQL.deletePlayer, "p1")).toThrow(/FOREIGN KEY/);
    run(SQL.deletePlayerResults, "p1");
    run(SQL.deletePlayer, "p1");
    expect(all("SELECT COUNT(*) AS n FROM sessions")).toEqual([{ n: 0 }]);
    expect(all("SELECT COUNT(*) AS n FROM emails")).toEqual([{ n: 0 }]);
    expect(all(SQL.leaderboard)).toEqual([{ callsign: "Kite", games: 1, wins: 0, draws: 0 }]);
  });

  it("skips the result of a player deleted mid-match instead of failing the whole record", () => {
    player("p2", "Kite");
    finished("AAAAAA", 1, [["p1", "solar", "win"], ["p2", "cobalt", "loss"]]);
    expect(all("SELECT player_id FROM match_players")).toEqual([{ player_id: "p2" }]);
  });

  // Chapter 4
  it("hands out AI turns until the day's allowance is used, then none", () => {
    const take = (day: string, limit: number) => db.prepare(SQL.takeAiTurn).get(day, limit, "owner", 12, "game", 18);
    expect(take("2026-12-16", 2)).toEqual({ turns: 1 });
    expect(take("2026-12-16", 2)).toEqual({ turns: 2 });
    expect(take("2026-12-16", 2)).toBeUndefined();
    // A new day starts again from one.
    expect(take("2026-12-17", 2)).toEqual({ turns: 1 });
    run(SQL.addAiUsage, "2026-12-16", 1800, 200, 89.5);
    run(SQL.addAiUsage, "2026-12-16", 1700, 150, 80);
    expect(all("SELECT turns, input_tokens, output_tokens, neurons FROM ai_usage WHERE day = '2026-12-16'")).toEqual([
      { turns: 2, input_tokens: 3500, output_tokens: 350, neurons: 169.5 },
    ]);
  });

  it("charges accepted reservations once, honours existing usage and resets owner and game budgets at midnight", () => {
    run("INSERT INTO ai_usage(day, turns) VALUES ('today', 5)");
    const take = (owner: string, game: string, day = "today") => db.prepare(SQL.takeAiTurn).get(day, 9, owner, 2, game, 1);
    expect(take("A", "first")).toEqual({ turns: 6 });
    expect(take("A", "first")).toBeUndefined();
    expect(take("A", "second")).toEqual({ turns: 7 });
    expect(take("A", "third")).toBeUndefined();
    expect(take("B", "third")).toEqual({ turns: 8 });
    expect(take("B", "fourth")).toEqual({ turns: 9 });
    expect(take("C", "fifth")).toBeUndefined();
    expect(take("A", "first", "tomorrow")).toEqual({ turns: 1 });
    expect(all("SELECT day FROM ai_reservations")).toEqual([{ day: "tomorrow" }]);
    expect(all("SELECT turns FROM ai_usage WHERE day = ?1", "today")).toEqual([{ turns: 9 }]);
  });

  it("returns lobby capacity on release or expiry, independently of other creators", () => {
    const reserve = (ticket: string, owner: string, now: number) => db.prepare(SQL.reserveLobby).get(ticket, owner, now + 10, now, 1);
    expect(reserve("one", "A", 1)).toBeDefined();
    expect(reserve("two", "A", 2)).toBeUndefined();
    expect(reserve("three", "B", 3)).toBeDefined();
    run(SQL.releaseLobby, "one");
    expect(reserve("two", "A", 4)).toBeDefined();
    expect(reserve("four", "B", 13)).toBeDefined();
    run(SQL.clearLobbies, 13);
    expect(all("SELECT ticket FROM open_lobbies ORDER BY ticket")).toEqual([{ ticket: "four" }, { ticket: "two" }]);
  });

  it("closes registration before the last entry or lets the tournament start, never both", () => {
    for (const id of ["a", "b"]) run(SQL.createTournament, id, id, 4, 2, 5, "https://game.example", 1);
    for (const name of ["A", "B", "C", "D"]) {
      player(name, name);
      run(SQL.enterTournament, "a", name);
    }
    expect(all(SQL.registrations).map((t) => t.id)).toEqual(["b"]);
    expect(run(SQL.cancelRegistration, "a").changes).toBe(0);
    expect(run(SQL.cancelRegistration, "b").changes).toBe(1);
    expect(run(SQL.enterTournament, "b", "A").changes).toBe(0);
    expect(all(SQL.registrations)).toEqual([]);
  });
});
