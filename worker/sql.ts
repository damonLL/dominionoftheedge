// Every SQL statement the game runs against D1, in one place.
//
// D1 is SQLite, so tools/test/sql.test.ts runs the migrations and these
// exact statements against Node's built-in SQLite to check them. Parameters
// are numbered (?1, ?2) and always bound, never pasted into the string.

export const SQL = {
  createTournament: `INSERT INTO tournaments (id, name, size, rounds, minutes, origin, created_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  tournaments: `SELECT id, name, size, champion, cancelled,
    (SELECT COUNT(*) FROM tournament_entries WHERE tournament = t.id) AS entered
    FROM tournaments t ORDER BY created_at DESC LIMIT 20`,
  tournament: `SELECT id, name, size, rounds AS maxRounds, minutes AS deadlineMinutes, champion, origin, cancelled
    FROM tournaments WHERE id = ?1`,
  // Count and claim in one statement. Two requests can't both get the last seat.
  enterTournament: `INSERT INTO tournament_entries (tournament, seed, player)
    SELECT t.id, COUNT(e.seed) + 1, ?2 FROM tournaments t LEFT JOIN tournament_entries e ON t.id = e.tournament
    WHERE t.id = ?1 AND t.cancelled = 0 GROUP BY t.id HAVING COUNT(e.seed) < t.size
    ON CONFLICT(tournament, player) DO NOTHING`,
  cancelRegistration: `UPDATE tournaments SET cancelled = 1 WHERE id = ?1 AND cancelled = 0
    AND (SELECT COUNT(*) FROM tournament_entries WHERE tournament = ?1) < size`,
  registrations: `SELECT id, name, size, (SELECT COUNT(*) FROM tournament_entries WHERE tournament = t.id) AS entered
    FROM tournaments t WHERE cancelled = 0 AND champion IS NULL AND entered < size ORDER BY created_at DESC LIMIT 30`,
  entrants: `SELECT e.seed, e.player AS id, COALESCE(p.callsign, 'Former player') AS callsign
    FROM tournament_entries e LEFT JOIN players p ON p.id = e.player WHERE tournament = ?1 ORDER BY seed`,
  games: `SELECT stage, slot, code, solar, cobalt, winner, draw FROM tournament_games WHERE tournament = ?1 ORDER BY stage, slot`,
  fixture: `INSERT INTO tournament_games (tournament, stage, slot, code, solar, cobalt)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(tournament, stage, slot) DO NOTHING`,
  advance: `UPDATE tournament_games SET winner = ?2, draw = ?3 WHERE code = ?1 AND winner IS NULL`,
  champion: `UPDATE tournaments SET champion = ?2 WHERE id = ?1 AND champion IS NULL`,

  insertPlayer: "INSERT INTO players (id, callsign, callsign_key, created_at) VALUES (?1, ?2, ?3, ?4)",
  insertSession: "INSERT INTO sessions (token_hash, player_id, created_at) VALUES (?1, ?2, ?3)",
  deleteSession: "DELETE FROM sessions WHERE token_hash = ?1",

  // #region snippet:sql-session
  playerBySession: `
    SELECT p.id, p.callsign
    FROM sessions s JOIN players p ON p.id = s.player_id
    WHERE s.token_hash = ?1 AND s.created_at > ?2`,
  // #endregion

  // #region snippet:sql-record
  // ON CONFLICT DO NOTHING makes recording a result safe to retry: a second attempt changes nothing.
  // INSERT OR IGNORE would also do that, but it silently drops rows that break a CHECK constraint too.
  insertMatch: `
    INSERT INTO matches (code, map_id, rounds, finished_at) VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT (code) DO NOTHING`,
  // Chapter 3: a player can delete themselves mid-match, so only insert players that still exist.
  // Otherwise the foreign key would fail the whole batch, and every retry with it.
  insertMatchPlayer: `
    INSERT INTO match_players (match_code, player_id, faction, result, worlds)
    SELECT ?1, ?2, ?3, ?4, ?5 WHERE EXISTS (SELECT 1 FROM players WHERE id = ?2)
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

  // --- Chapter 3: email addresses and deleting a player ---------------------------

  // #region snippet:sql-set-email
  // One statement both saves the address and enforces the wait between confirmation emails:
  // the update only happens if the last one went out before ?6. Zero rows changed means "too soon".
  setEmail: `
    INSERT INTO emails (player_id, address, confirmed_at, confirm_hash, sent_at, unsubscribe_token)
    VALUES (?1, ?2, NULL, ?3, ?4, ?5)
    ON CONFLICT (player_id) DO UPDATE SET
      address = excluded.address, confirmed_at = NULL, confirm_hash = excluded.confirm_hash,
      sent_at = excluded.sent_at, unsubscribe_token = excluded.unsubscribe_token
    WHERE emails.sent_at <= ?6`,
  // #endregion
  confirmEmail: `
    UPDATE emails SET confirmed_at = ?2, confirm_hash = NULL
    WHERE confirm_hash = ?1 AND sent_at > ?3
    RETURNING address`,
  emailStatus: "SELECT address, confirmed_at AS confirmedAt, sent_at AS sentAt FROM emails WHERE player_id = ?1",
  deliverableEmail: "SELECT address, unsubscribe_token AS unsubscribeToken FROM emails WHERE player_id = ?1 AND confirmed_at IS NOT NULL",
  confirmedSender: "SELECT 1 AS ok FROM emails WHERE player_id = ?1 AND address = ?2 AND confirmed_at IS NOT NULL",
  deleteEmail: "DELETE FROM emails WHERE player_id = ?1",
  unsubscribe: "DELETE FROM emails WHERE unsubscribe_token = ?1 RETURNING player_id",

  // #region snippet:sql-delete-player
  // Sessions and the email address go with the player (ON DELETE CASCADE). Results don't
  // cascade, on purpose, so deleting them is a separate statement in the same batch.
  deletePlayerResults: "DELETE FROM match_players WHERE player_id = ?1",
  deletePlayer: "DELETE FROM players WHERE id = ?1",
  // #endregion

  // Chapter 6: reservations expire even if a match fails to release one.
  reserveLobby: `INSERT INTO open_lobbies(ticket, owner, expires)
    SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM open_lobbies WHERE owner = ?2 AND expires > ?4) < ?5
    RETURNING ticket`,
  clearLobbies: "DELETE FROM open_lobbies WHERE expires <= ?1",
  releaseLobby: "DELETE FROM open_lobbies WHERE ticket = ?1",
  aiCosts: "SELECT day, turns, neurons FROM ai_usage WHERE day >= ?1 ORDER BY day DESC LIMIT 30",
  costDays: "SELECT day, collected_at, metrics FROM cost_days WHERE day >= ?1 ORDER BY day DESC LIMIT 30",

  // #region snippet:sql-ai-turn
  // Read all three budgets in the same statement. The trigger charges only accepted turns.
  takeAiTurn: `
    INSERT INTO ai_reservations(day, turns, owner, game)
    SELECT ?1, used + 1, ?3, ?5 FROM (SELECT COALESCE((SELECT turns FROM ai_usage WHERE day = ?1), 0) AS used)
    WHERE used < ?2
      AND (SELECT COUNT(*) FROM ai_reservations WHERE day = ?1 AND owner = ?3) < ?4
      AND (SELECT COUNT(*) FROM ai_reservations WHERE day = ?1 AND game = ?5) < ?6
    RETURNING turns`,
  // #endregion
  addAiUsage: "UPDATE ai_usage SET input_tokens = input_tokens + ?2, output_tokens = output_tokens + ?3, neurons = neurons + ?4 WHERE day = ?1",
} as const;
