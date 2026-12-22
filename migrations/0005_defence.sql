-- A reservation is also the receipt. Rejecting a turn never debits another budget.
CREATE TABLE ai_reservations (
  day TEXT NOT NULL,
  turns INTEGER NOT NULL,
  owner TEXT NOT NULL,
  game TEXT NOT NULL,
  PRIMARY KEY (day, turns)
);
CREATE INDEX ai_by_owner ON ai_reservations(day, owner);
CREATE INDEX ai_by_game ON ai_reservations(day, game);

-- #region snippet:sql-charge
CREATE TRIGGER charge_turn AFTER INSERT ON ai_reservations BEGIN
  INSERT INTO ai_usage(day, turns) VALUES (NEW.day, 1)
  ON CONFLICT(day) DO UPDATE SET turns = turns + 1;
  DELETE FROM ai_reservations WHERE day < NEW.day;
END;
-- #endregion

CREATE TABLE open_lobbies (
  ticket TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX lobbies_by_owner ON open_lobbies(owner, expires);
CREATE INDEX lobbies_by_expiry ON open_lobbies(expires);

ALTER TABLE tournaments ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1));
