import { useState } from "react";
import { SiteFooter } from "./About";
import { FACTIONS, FACTION_IDS, type FactionId } from "../../engine";
import { usePalette } from "../prefs";
import { Emblem } from "./Emblem";
import { FactionMark, MARK_NAMES } from "./FactionMark";
import { deadlineLength } from "./Deadline";

export type PlayMode = "online" | "hotseat" | "sandbox";

export interface SetupResult {
  factions: FactionId[];
  commanders: Partial<Record<FactionId, string>>;
  maxRounds: number;
  mode: PlayMode;
  /** Online only: the faction this device commands. */
  creatorFaction: FactionId;
  /** Chapter 3, online only: minutes per round, or null to wait for every commander. */
  deadlineMinutes: number | null;
  /** Chapter 4: seats for AI commanders. Never the creator's own seat, and never every seat. */
  ai: FactionId[];
}

/** Chapter 3: round deadline choices, in minutes. Five minutes is long enough to watch an alarm fire. */
const DEADLINES: (number | null)[] = [null, 5, 24 * 60, 3 * 24 * 60];

const MODE_NOTE: Record<PlayMode, string> = {
  online:
    "Online: you get a join code to send to the other commanders. Each of you plays from your own device, and the match starts when every seat is taken.",
  hotseat: "Pass and play: commanders take turns on this device. The screen hides each player's orders from the others.",
  sandbox: "Sandbox: you command every faction and see all orders. Good for exploring the rules.",
};

const DEFAULT_NAMES: Record<FactionId, string> = {
  solar: "Director Vale",
  cobalt: "Admiral Rask",
  viridian: "Speaker Okoro",
  ultraviolet: "The Broker",
};

export function SetupScreen(props: {
  /** Chapter 2: the signed-in player's callsign, used as their commander name. */
  callsign: string | null;
  onLaunch: (r: SetupResult) => Promise<void>;
  onBack: () => void;
  onDisplay: () => void;
}) {
  const { callsign } = props;
  const palette = usePalette();
  const [picked, setPicked] = useState<FactionId[]>(["solar", "ultraviolet"]);
  const [names, setNames] = useState<Record<FactionId, string>>(() => (callsign ? { ...DEFAULT_NAMES, solar: callsign } : DEFAULT_NAMES));
  const [maxRounds, setMaxRounds] = useState(12);
  const [mode, setMode] = useState<PlayMode>("online");
  const [mine, setMine] = useState<FactionId>("solar");
  const [deadline, setDeadline] = useState<number | null>(null);
  // Chapter 4: which factions an AI commander plays. Sandbox has none: you command every faction there.
  const [aiSeats, setAiSeats] = useState<FactionId[]>([]);
  const aiIn = mode === "sandbox" ? [] : aiSeats.filter((f) => picked.includes(f) && !(mode === "online" && f === mine));
  const isAi = (f: FactionId) => aiIn.includes(f);
  // Someone has to play: in pass and play, the last seat for a person can't become an AI seat.
  const canBeAi = (f: FactionId) => picked.includes(f) && !(mode === "online" && f === mine) && (isAi(f) || picked.filter((p) => !isAi(p)).length > 1);
  const setAi = (f: FactionId, on: boolean) => setAiSeats((a) => (on ? [...a.filter((x) => x !== f), f] : a.filter((x) => x !== f)));

  // Your callsign follows you to whichever faction you command, unless you've typed another name.
  const pickMine = (f: FactionId) => {
    if (callsign) {
      setNames((n) => ({
        ...n,
        [mine]: n[mine] === callsign ? DEFAULT_NAMES[mine] : n[mine],
        [f]: n[f] === DEFAULT_NAMES[f] ? callsign : n[f],
      }));
    }
    setMine(f);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (f: FactionId) =>
    setPicked((p) => (p.includes(f) ? (p.length > 2 ? p.filter((x) => x !== f) : p) : [...p, f]));

  const launch = async () => {
    setBusy(true);
    setError(null);
    try {
      const factions = FACTION_IDS.filter((f) => picked.includes(f));
      const creatorFaction = factions.includes(mine) ? mine : factions[0]!;
      const ai = factions.filter((f) => isAi(f) && !(mode === "online" && f === creatorFaction));
      await props.onLaunch({ factions, commanders: names, maxRounds, mode, creatorFaction, deadlineMinutes: mode === "online" ? deadline : null, ai });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="setup">
      <div className="setup__inner">
        <header className="setup__head">
          <div className="eyebrow eyebrow--lit">Mission setup</div>
          <h1 className="setup__title">Choose who fights for the Edge</h1>
          <p className="setup__sub">Pick two to four factions. Every seat is equal; the map is mirrored corner to corner.</p>
        </header>

        <ul className="factions">
          {FACTION_IDS.map((f) => {
            const on = picked.includes(f);
            return (
              <li key={f} className={`fcard ${on ? "fcard--on" : ""}`} style={{ "--c": palette.faction[f] } as React.CSSProperties}>
                <button className="fcard__toggle" onClick={() => toggle(f)} aria-pressed={on}>
                  <Emblem faction={f} size={96} />
                  <span className="fcard__name">
                    <FactionMark faction={f} size={11} /> {FACTIONS[f].name}
                  </span>
                  <span className="fcard__motto">{FACTIONS[f].motto}</span>
                  <span className="fcard__state">
                    {on ? "✓ In play" : "Sitting out"} · {MARK_NAMES[f]} mark
                  </span>
                </button>
                <label className="fcard__field">
                  <span>Commander{isAi(f) ? " (AI)" : ""}</span>
                  <input
                    value={names[f]}
                    disabled={!on || (mode === "online" && f !== mine && !isAi(f))}
                    placeholder={mode === "online" && f !== mine && !isAi(f) ? "Chosen when they join" : undefined}
                    maxLength={24}
                    onChange={(e) => setNames({ ...names, [f]: e.target.value })}
                  />
                </label>
                {mode !== "sandbox" && (
                  <div className="fcard__who" role="group" aria-label={`Who commands the ${FACTIONS[f].short} fleets`}>
                    <button className={`fcard__who-opt ${on && !isAi(f) ? "fcard__who-opt--on" : ""}`} aria-pressed={on && !isAi(f)} disabled={!on} onClick={() => setAi(f, false)}>
                      Person
                    </button>
                    <button
                      className={`fcard__who-opt ${isAi(f) ? "fcard__who-opt--on" : ""}`}
                      aria-pressed={isAi(f)}
                      disabled={!canBeAi(f)}
                      title={mode === "online" && f === mine ? "This is your seat" : undefined}
                      onClick={() => setAi(f, true)}
                    >
                      AI commander
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <div className="setup__options">
          <fieldset className="seg">
            <legend>Round limit</legend>
            {[8, 12, 20].map((n) => (
              <label key={n} className={`seg__opt ${maxRounds === n ? "seg__opt--on" : ""}`}>
                <input type="radio" name="rounds" checked={maxRounds === n} onChange={() => setMaxRounds(n)} />
                {n} rounds
              </label>
            ))}
          </fieldset>
          <fieldset className="seg">
            <legend>Play mode</legend>
            {(
              [
                ["online", "Online"],
                ["hotseat", "Pass and play"],
                ["sandbox", "Sandbox"],
              ] as const
            ).map(([id, label]) => (
              <label key={id} className={`seg__opt ${mode === id ? "seg__opt--on" : ""}`}>
                <input type="radio" name="mode" checked={mode === id} onChange={() => setMode(id)} />
                {label}
              </label>
            ))}
          </fieldset>
          {mode === "online" && (
            <fieldset className="seg">
              <legend>You command</legend>
              {FACTION_IDS.filter((f) => picked.includes(f)).map((f) => (
                <label key={f} className={`seg__opt ${mine === f ? "seg__opt--on" : ""}`} style={{ "--c": palette.faction[f] } as React.CSSProperties}>
                  <input type="radio" name="mine" checked={mine === f} onChange={() => pickMine(f)} />
                  <FactionMark faction={f} size={10} /> {FACTIONS[f].short}
                </label>
              ))}
            </fieldset>
          )}
          {mode === "online" && (
            <fieldset className="seg">
              <legend>Round deadline</legend>
              {DEADLINES.map((d) => (
                <label key={d ?? "none"} className={`seg__opt ${deadline === d ? "seg__opt--on" : ""}`}>
                  <input type="radio" name="deadline" checked={deadline === d} onChange={() => setDeadline(d)} />
                  {d === null ? "None" : deadlineLength(d)}
                </label>
              ))}
            </fieldset>
          )}
          <div className="setup__notes">
            <p className="setup__mode-note">{MODE_NOTE[mode]}</p>
            {aiIn.length > 0 && (
              <p className="setup__mode-note">
                AI commanders: each one is an Agent that asks a Workers AI model for its orders every round and talks on the
                match's comms channel. The engine checks every order, so they play by the same rules as you.
                {mode === "online" && picked.length - aiIn.length === 1 ? " Every other seat is an AI commander, so the match starts at once." : ""}
              </p>
            )}
            {mode === "online" && deadline !== null && (
              <p className="setup__mode-note">
                Play by mail: each round resolves {deadlineLength(deadline)} after it starts, with the orders sealed by then, and
                fleets without orders hold. Signed-in commanders who add an email address get a turn report every round and can
                reply with their orders.
              </p>
            )}
            {mode === "online" && (
              <p className="setup__account">
                {callsign && aiIn.length > 0 ? (
                  <>
                    Signed in as <strong>{callsign}</strong>. Matches with AI commanders aren't ranked, so this one won't change the
                    leaderboard.
                  </>
                ) : callsign ? (
                  <>
                    Signed in as <strong>{callsign}</strong>. When this match ends, your result is recorded in D1 and counts
                    for the leaderboard.
                  </>
                ) : (
                  "Playing as a guest, so this match won't be recorded. Sign up on the title screen to appear on the leaderboard."
                )}
              </p>
            )}
          </div>
        </div>

        {error && <p className="setup__error" role="alert">{error}</p>}

        <footer className="setup__foot">
          <span className="setup__foot-left">
            <button className="btn btn--ghost" onClick={props.onBack}>Back</button>
            <button className="btn btn--ghost" onClick={props.onDisplay}>Display and accessibility</button>
          </span>
          <button className="btn btn--primary btn--large" onClick={launch} disabled={busy}>
            {busy
              ? "Asking a Durable Object for a new galaxy…"
              : mode === "online" && picked.length - aiIn.length === 1
                ? `Start against ${aiIn.length} AI ${aiIn.length === 1 ? "commander" : "commanders"}`
                : mode === "online"
                  ? `Create an online match for ${picked.length}`
                  : `Launch with ${picked.length} factions`}
          </button>
        </footer>
        <SiteFooter />
      </div>
    </div>
  );
}
