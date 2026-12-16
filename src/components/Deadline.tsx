import { useEffect, useState } from "react";
import type { Deadline } from "../../shared/match";

// Chapter 3: round deadlines. The Durable Object's alarm decides when a round
// resolves. These only show the time left, from the deadline in the match view.

/** "5 minutes", "1 day", "3 days". */
export function deadlineLength(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} ${minutes === 1440 ? "day" : "days"}`;
  if (minutes % 60 === 0) return `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}`;
  return `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
}

/** "4:05" under an hour, "2 h 13 min" under a day, then "3 d 4 h". */
export function timeLeft(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  const m = Math.floor(s / 60);
  if (m < 1440) return `${Math.floor(m / 60)} h ${m % 60} min`;
  return `${Math.floor(m / 1440)} d ${Math.floor((m % 1440) / 60)} h`;
}

export const localTime = (at: number) =>
  new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** Re-renders every second while there's a deadline to count down to. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

/** The countdown in the game's header, next to the round number. */
export function DeadlineClock(props: { deadline: Deadline | null }) {
  const at = props.deadline?.at ?? null;
  const now = useNow(at !== null);
  if (!props.deadline || at === null) return null;
  const left = at - now;
  return (
    <span className={`hud__deadline ${left < 60_000 ? "hud__deadline--soon" : ""}`} title={`Resolves ${localTime(at)}`}>
      <span className="hud__label">Deadline</span>
      <span className="hud__value hud__value--small" aria-label={`Round resolves at ${localTime(at)}`}>
        {left > 0 ? timeLeft(left) : "now"}
      </span>
    </span>
  );
}
