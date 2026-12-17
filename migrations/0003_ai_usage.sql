-- Chapter 4: how much the AI commanders used Workers AI, one row per day (UTC).
--
-- Workers AI's free allowance resets every day at 00:00 UTC. Each AI turn adds one
-- to `turns` before the model is called, and only while the day is under its limit
-- (AI_DAILY_TURNS), so the game can't spend more than that however many matches run.
-- The token counts come back with each answer and show what a turn really costs.

-- #region snippet:sql-ai-usage
CREATE TABLE ai_usage (
  day TEXT PRIMARY KEY,
  turns INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  -- Estimated from the model's published price per token. Zero for models the game has no price for.
  neurons REAL NOT NULL DEFAULT 0
);
-- #endregion
