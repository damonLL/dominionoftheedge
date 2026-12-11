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
  it("refuses a second callsign that differs only in case", () => {
    player("p1", "Nova");
    expect(() => player("p2", "NOVA")).toThrow(/UNIQUE constraint failed: players.callsign_key/);
  });

  it("finds the player for a session hash, and nothing once it's deleted", () => {
    player("p1", "Nova");
    run(SQL.insertSession, "hash-1", "p1", 1);
    expect(db.prepare(SQL.playerBySession).get("hash-1")).toEqual({ id: "p1", callsign: "Nova" });
    run(SQL.deleteSession, "hash-1");
    expect(db.prepare(SQL.playerBySession).get("hash-1")).toBeUndefined();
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
