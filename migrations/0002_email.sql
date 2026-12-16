-- Chapter 3: email addresses for turn reports.
--
-- Optional, one per player, and in its own table so removing it is one DELETE
-- that leaves nothing behind. Deleting the player deletes it too (ON DELETE CASCADE).

-- #region snippet:sql-emails
CREATE TABLE emails (
  player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  -- Lower-cased. Nothing is sent to it until the link in the confirmation email is used.
  address TEXT NOT NULL,
  confirmed_at INTEGER,
  -- SHA-256 of the token in the confirmation link, cleared once it's used.
  confirm_hash TEXT UNIQUE,
  -- When the last confirmation email was queued. Limits how often one player can send one.
  sent_at INTEGER NOT NULL,
  -- In the unsubscribe link of every email. Kept as it is, not hashed, because each new
  -- email needs it, and all it can do is remove this row.
  unsubscribe_token TEXT NOT NULL UNIQUE
);
-- #endregion
