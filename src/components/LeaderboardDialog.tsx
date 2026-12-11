import { useEffect, useRef, useState } from "react";
import { FACTIONS } from "../../engine";
import type { HistoryEntry, LeaderboardResponse, MatchResult } from "../../shared/api";
import { useAccount } from "../account";
import { api } from "../api";
import { usePalette } from "../prefs";
import { useDialog } from "../use-dialog";
import { FactionMark } from "./FactionMark";

const RESULT: Record<MatchResult, { icon: string; text: string }> = {
  win: { icon: "✓", text: "Win" },
  draw: { icon: "=", text: "Draw" },
  loss: { icon: "✕", text: "Loss" },
};

function ago(at: number): string {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  if (s < 10) return "just now";
  if (s < 90) return `${s} seconds ago`;
  const m = Math.round(s / 60);
  if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} hours ago`;
  return new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

const when = (at: number) => new Date(at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function LeaderboardDialog(props: { onClose: () => void; onSignUp: (() => void) | null }) {
  const { ref, onKeyDown } = useDialog(props.onClose);
  const { player } = useAccount();
  const palette = usePalette();
  const [board, setBoard] = useState<LeaderboardResponse | null>(null);
  const [history, setHistory] = useState<HistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // StrictMode runs effects twice in development; ask once.
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    const fail = (err: unknown) => setError(err instanceof Error ? err.message : String(err));
    api.leaderboard().then(setBoard, fail);
    if (player) api.myMatches().then((r) => setHistory(r.matches), fail);
  }, [player]);

  const rows = board?.leaderboard.rows ?? [];

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-labelledby="board-title" onClick={props.onClose}>
      <div ref={ref} className="modal panel board" onClick={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="eyebrow">Chapter 2 · Workers KV and D1</div>
        <h2 id="board-title" className="modal__title">Leaderboard</h2>

        {!board && !error && <p className="board__note">Reading the leaderboard…</p>}
        {board && (
          <p className="board__note">
            <span className={`svc ${board.source === "kv" ? "svc--kv" : "svc--d1"}`}>{board.source === "kv" ? "KV" : "D1"}</span>{" "}
            {board.source === "kv" && board.leaderboard.publishedAt
              ? `Published to Workers KV ${ago(board.leaderboard.publishedAt)}, when the last online match ended. Every data centre serves this copy.`
              : "Nothing has been published to Workers KV yet, so the Worker asked D1 directly."}
          </p>
        )}

        {board && rows.length === 0 && (
          <p className="board__empty">No signed-in commander has finished an online match yet. Be the first.</p>
        )}
        {rows.length > 0 && (
          <table className="board__table">
            <caption className="sr-only">Top commanders by wins, then draws</caption>
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Commander</th>
                <th scope="col">Wins</th>
                <th scope="col">Draws</th>
                <th scope="col">Games</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const you = player?.callsign === r.callsign;
                return (
                  <tr key={r.callsign} className={you ? "board__you" : undefined}>
                    <td>{i + 1}</td>
                    <th scope="row">
                      {r.callsign}
                      {you && <span className="board__tag"> (you)</span>}
                    </th>
                    <td>{r.wins}</td>
                    <td>{r.draws}</td>
                    <td>{r.games}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <h3 className="board__h">Your matches</h3>
        {!player && (
          <div className="board__guest">
            <p>
              You're playing as a guest, so your matches aren't recorded.
              {props.onSignUp ? " Sign up to keep a record and appear on the leaderboard." : ""}
            </p>
            {props.onSignUp && (
              <button className="btn btn--primary btn--small" onClick={props.onSignUp}>
                Sign up
              </button>
            )}
          </div>
        )}
        {player && !history && !error && <p className="board__note">Reading your matches from D1…</p>}
        {player && history && history.length === 0 && (
          <p className="board__empty">No finished online matches yet. Matches count once every round is played or someone wins.</p>
        )}
        {history && history.length > 0 && (
          <ul className="history">
            {history.map((h) => (
              <li key={h.code} className={`history__row history__row--${h.result}`} style={{ "--c": palette.faction[h.faction] } as React.CSSProperties}>
                <span className="history__result">
                  <span aria-hidden="true">{RESULT[h.result].icon}</span> {RESULT[h.result].text}
                </span>
                <span className="history__main">
                  <span className="history__faction">
                    <FactionMark faction={h.faction} size={10} /> {FACTIONS[h.faction].short} · {h.worlds} worlds · {h.rounds} rounds
                  </span>
                  <span className="history__vs">
                    {h.others.length
                      ? `vs ${h.others.map((o) => `${o.callsign} (${FACTIONS[o.faction].short})`).join(", ")}`
                      : "No other signed-in commanders"}
                  </span>
                </span>
                <span className="history__when">
                  {when(h.finishedAt)}
                  <span className="history__code">Match {h.code}</span>
                </span>
              </li>
            ))}
          </ul>
        )}

        {error && (
          <p className="setup__error" role="alert">
            {error}
          </p>
        )}
        <div className="signup__actions">
          <button className="btn btn--ghost" onClick={props.onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
