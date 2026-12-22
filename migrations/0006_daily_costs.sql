-- Optional operator snapshots. No credentials, player identifiers or raw logs.
CREATE TABLE cost_days (
  day TEXT PRIMARY KEY,
  collected_at INTEGER NOT NULL,
  metrics TEXT NOT NULL CHECK(json_valid(metrics))
);
