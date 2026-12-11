// Every SQL statement the game runs against D1, in one place.
//
// D1 is SQLite, so tools/test/sql.test.ts runs the migrations and these
// exact statements against Node's built-in SQLite to check them. Parameters
// are numbered (?1, ?2) and always bound, never pasted into the string.

export const SQL = {
  insertPlayer: "INSERT INTO players (id, callsign, callsign_key, created_at) VALUES (?1, ?2, ?3, ?4)",
  insertSession: "INSERT INTO sessions (token_hash, player_id, created_at) VALUES (?1, ?2, ?3)",
  deleteSession: "DELETE FROM sessions WHERE token_hash = ?1",

  // #region snippet:sql-session
  playerBySession: `
    SELECT p.id, p.callsign
    FROM sessions s JOIN players p ON p.id = s.player_id
    WHERE s.token_hash = ?1`,
  // #endregion

  // #region snippet:sql-record
  // ON CONFLICT DO NOTHING makes recording a result safe to retry: a second attempt changes nothing.
  // INSERT OR IGNORE would also do that, but it silently drops rows that break a CHECK constraint too.
  insertMatch: `
    INSERT INTO matches (code, map_id, rounds, finished_at) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT (code) DO NOTHING`,
  insertMatchPlayer: `
    INSERT INTO match_players (match_code, player_id, faction, result, worlds) VALUES (?1, ?2, ?3, ?4, ?5)
    ON CONFLICT (match_code, player_id) DO NOTHING`,
  // #endregion

  // #region snippet:sql-leaderboard
  leaderboard: `
    SELECT p.callsign AS callsign,
           COUNT(*) AS games,
           SUM(mp.result = 'win') AS wins,
           SUM(mp.result = 'draw') AS draws
    FROM match_players mp JOIN players p ON p.id = mp.player_id
    GROUP BY mp.player_id
    ORDER BY wins DESC, draws DESC, games ASC, p.callsign_key ASC
    LIMIT 20`,
  // #endregion

  // #region snippet:sql-history
  history: `
    SELECT m.code, m.map_id AS mapId, m.rounds, m.finished_at AS finishedAt,
           mp.faction, mp.result, mp.worlds,
           (SELECT json_group_array(json_object('callsign', p.callsign, 'faction', o.faction, 'result', o.result))
            FROM match_players o JOIN players p ON p.id = o.player_id
            WHERE o.match_code = m.code AND o.player_id != ?1) AS others
    FROM match_players mp JOIN matches m ON m.code = mp.match_code
    WHERE mp.player_id = ?1
    ORDER BY m.finished_at DESC
    LIMIT 20`,
  // #endregion
} as const;
