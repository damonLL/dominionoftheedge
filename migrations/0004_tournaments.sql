CREATE TABLE tournaments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  size INTEGER NOT NULL CHECK (size IN (4, 8)),
  rounds INTEGER NOT NULL CHECK (rounds BETWEEN 2 AND 12),
  minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  origin TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  champion INTEGER CHECK (champion BETWEEN 1 AND size)
);
CREATE INDEX tournaments_by_date ON tournaments(created_at DESC);

-- A deleted player leaves a numbered seed. The bracket never shifts under a match.
CREATE TABLE tournament_entries (
  tournament TEXT NOT NULL REFERENCES tournaments(id),
  seed INTEGER NOT NULL,
  player TEXT REFERENCES players(id) ON DELETE SET NULL,
  PRIMARY KEY (tournament, seed),
  UNIQUE (tournament, player)
);
CREATE INDEX entries_by_player ON tournament_entries(player);

CREATE TABLE tournament_games (
  tournament TEXT NOT NULL REFERENCES tournaments(id),
  stage INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  code TEXT NOT NULL UNIQUE,
  solar INTEGER NOT NULL,
  cobalt INTEGER NOT NULL,
  winner INTEGER CHECK (winner IN (solar, cobalt)),
  draw INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tournament, stage, slot),
  FOREIGN KEY (tournament, solar) REFERENCES tournament_entries(tournament, seed),
  FOREIGN KEY (tournament, cobalt) REFERENCES tournament_entries(tournament, seed)
);
