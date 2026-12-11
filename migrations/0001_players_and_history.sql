-- Chapter 2: players, their sessions, and the results of finished matches.
--
-- D1 is SQLite. Apply locally with `npm run db:migrate:local` and to the
-- deployed database with `npm run db:migrate`. Wrangler records each file it
-- has applied in a d1_migrations table, so every file runs once.

-- #region snippet:sql-schema
-- A player is a callsign. There are no passwords: a player signs in with a
-- session cookie on the device they signed up from.
CREATE TABLE players (
  id TEXT PRIMARY KEY,
  callsign TEXT NOT NULL,
  -- Lower-cased copy, so "Nova" and "nova" can't both exist.
  -- The database enforces it, which also settles two sign-ups racing for one name.
  callsign_key TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

-- Only a SHA-256 hash of each session token is stored, as with seat tokens.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);
CREATE INDEX sessions_by_player ON sessions(player_id);

-- One row per finished online match, written by the match's Durable Object.
CREATE TABLE matches (
  code TEXT PRIMARY KEY,
  map_id TEXT NOT NULL,
  rounds INTEGER NOT NULL,
  finished_at INTEGER NOT NULL
);

-- One row per signed-in commander in a finished match.
CREATE TABLE match_players (
  match_code TEXT NOT NULL REFERENCES matches(code),
  player_id TEXT NOT NULL REFERENCES players(id),
  faction TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('win', 'draw', 'loss')),
  worlds INTEGER NOT NULL,
  PRIMARY KEY (match_code, player_id)
);
CREATE INDEX match_players_by_player ON match_players(player_id);
-- #endregion
