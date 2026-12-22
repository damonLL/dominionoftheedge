import { useEffect, useRef, useState } from "react";
import { SiteFooter } from "./About";
import { FACTIONS, FACTION_IDS, type FactionId } from "../../engine";
import { usePalette } from "../prefs";
import { Emblem } from "./Emblem";
import { FactionMark } from "./FactionMark";
import { deadlineLength } from "./Deadline";
import { MatchCheckRequired } from "../api";
import { useTurnstile } from "../turnstile";

export type PlayMode = "online" | "hotseat" | "sandbox";

export interface SetupResult {
  turnstile?: string;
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

type Role = "you" | "ai" | "invite" | "person" | "off";
type Roster = Record<FactionId, Role>;
const ROLES: Record<PlayMode, Role[]> = {
  online: ["you", "ai", "invite", "off"],
  hotseat: ["person", "ai", "off"],
  sandbox: ["you", "off"],
};
const LABEL = { you: "You", ai: "AI", invite: "Invite", person: "Person", off: "Off" };
const STATUS = { you: "Your faction", ai: "AI commander", invite: "Open seat", person: "Local player", off: "Sitting out" };
const MODES = [["online", "Online"], ["hotseat", "Pass and play"], ["sandbox", "Sandbox"]] as const;
const MODE_NOTE = {
  online: "Choose You to switch factions. AI plays automatically. Invite leaves a seat for a friend.",
  hotseat: "Take turns on this device. Choose Person for each local player or AI for a computer opponent.",
  sandbox: "You control every active faction and see all orders. Pick at least two factions to try out the rules.",
};

const DEFAULT_NAMES: Record<FactionId, string> = {
  solar: "Director Vale",
  cobalt: "Admiral Rask",
  viridian: "Speaker Okoro",
  ultraviolet: "The Broker",
};

export function SetupScreen(props: {
  siteKey: string | null;
  /** Chapter 2: the signed-in player's callsign, used as their commander name. */
  callsign: string | null;
  onLaunch: (r: SetupResult) => Promise<void>;
  onBack: () => void;
  onDisplay: () => void;
}) {
  const { callsign } = props;
  const palette = usePalette();
  const [names, setNames] = useState(DEFAULT_NAMES);
  const [myName, setMyName] = useState<string | null>(null);
  const [maxRounds, setMaxRounds] = useState(12);
  const [mode, setMode] = useState<PlayMode>("online");
  const [deadline, setDeadline] = useState<number | null>(null);
  const [rosters, setRosters] = useState<Record<PlayMode, Roster>>({
    online: { solar: "you", cobalt: "off", viridian: "off", ultraviolet: "invite" },
    hotseat: { solar: "person", cobalt: "off", viridian: "off", ultraviolet: "person" },
    sandbox: { solar: "you", cobalt: "off", viridian: "off", ultraviolet: "you" },
  });
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const check = useTurnstile(checking ? props.siteKey ?? "" : "", "match");
  const checkPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (checking) checkPanel.current?.scrollIntoView({ block: "center" });
  }, [checking]);
  const [error, setError] = useState<string | null>(null);
  const online = mode === "online";
  const roster = rosters[mode];
  const mine = FACTION_IDS.find((f) => rosters.online[f] === "you")!;
  const factions = FACTION_IDS.filter((f) => roster[f] !== "off");
  const ai = factions.filter((f) => roster[f] === "ai");
  const invites = factions.filter((f) => roster[f] === "invite").length;
  const commanders = online ? { ...names, [mine]: myName ?? callsign ?? DEFAULT_NAMES[mine] } : names;
  const problem = factions.length < 2 ? "Choose at least two factions to start." :
    ai.length === factions.length ? "Choose Person for at least one faction." : null;

  function assign(f: FactionId, role: Role) {
    const next = { ...roster };
    // Swap roles so moving to an AI seat keeps the same number of opponents.
    if (online && role === "you") next[mine] = roster[f];
    next[f] = role;
    setRosters({ ...rosters, [mode]: next });
  }

  function preset(opponents: 1 | 2 | 3, role: "ai" | "invite") {
    const rivals = FACTION_IDS.filter((f) => f !== mine);
    // Keep existing opponents first, then add inactive factions in display order.
    const seats = [...rivals.filter((f) => roster[f] !== "off"), ...rivals.filter((f) => roster[f] === "off")];
    const next = { ...roster };
    seats.forEach((f, i) => { next[f] = i < opponents ? role : "off"; });
    setRosters({ ...rosters, online: next });
  }

  const launch = async () => {
    if (problem || busy) return;
    setBusy(true);
    setError(null);
    try {
      await props.onLaunch({ factions, commanders, maxRounds, mode, creatorFaction: mine, deadlineMinutes: online ? deadline : null, ai, turnstile: check.token ?? undefined });
    } catch (err) {
      if (checking) check.reset();
      if (err instanceof MatchCheckRequired && props.siteKey) setChecking(true);
      else setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <div className="setup">
      <div className="setup__inner">
        <header className="setup__head">
          <h1 className="setup__title">Mission setup</h1>
          <fieldset className="seg">
            <legend>Play mode</legend>
            {MODES.map(([id, label]) => (
              <label key={id} className={`seg__opt ${mode === id ? "seg__opt--on" : ""}`}>
                <input type="radio" name="mode" checked={mode === id} onChange={() => setMode(id)} />
                {label}
              </label>
            ))}
          </fieldset>
        </header>

        {online && (
          <div className="setup__presets" role="group" aria-label="Quick setup">
            <span className="eyebrow">Quick setup</span>
            {([1, 2, 3] as const).map((count) => (
              <button key={count} className="btn btn--ghost" aria-pressed={!invites && ai.length === count} onClick={() => preset(count, "ai")}>
                {count} AI {count === 1 ? "opponent" : "opponents"}
              </button>
            ))}
            <button className="btn btn--ghost" aria-pressed={invites === 1 && !ai.length} onClick={() => preset(1, "invite")}>Invite a friend</button>
          </div>
        )}
        <h2 className="setup__roster" aria-live="polite">
          {online ? <>You command <strong style={{ color: palette.faction[mine] }}>{FACTIONS[mine].name}</strong></> : "Choose your factions"}
        </h2>
        <p className="setup__sub">{MODE_NOTE[mode]}</p>
        <ul className="factions">
          {FACTION_IDS.map((f) => {
            const role = roster[f];
            const yours = online && role === "you";
            const name = FACTIONS[f].short;
            return (
              <li key={f} className={`fcard fcard--${role}`} style={{ "--c": palette.faction[f] } as React.CSSProperties}>
                <div className="fcard__identity">
                  <span className="fcard__state">{STATUS[role]}</span>
                  <Emblem faction={f} size={96} />
                  <span className="fcard__name">
                    <FactionMark faction={f} size={11} /> {FACTIONS[f].name}
                  </span>
                  <span className="fcard__motto">{FACTIONS[f].motto}</span>
                </div>
                <div className="fcard__who" role="group" aria-label={`${name} commander`}>
                  {ROLES[mode].map((option) => (
                    <button key={option} className="fcard__who-opt" aria-pressed={role === option}
                      disabled={yours && option !== "you"} onClick={() => assign(f, option)}>
                      {LABEL[option]}
                    </button>
                  ))}
                </div>
                {role === "invite" || role === "off" ? (
                  <p className="fcard__hint">{role === "invite" ? "Share the join code after you create the match." : "Choose a role above to add this faction."}</p>
                ) : (
                  <label className="fcard__field">
                    <span>{yours ? "Your name" : role === "ai" ? "AI name" : "Commander name"}</span>
                    <input value={commanders[f]} maxLength={24} placeholder={DEFAULT_NAMES[f]}
                      aria-label={`${name} commander name`}
                      onChange={(e) => yours ? setMyName(e.target.value) : setNames({ ...names, [f]: e.target.value })} />
                  </label>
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
          {online && deadline !== null && <p className="setup__mode-note">Fleets without orders hold at the deadline. Add a confirmed email address to play by mail.</p>}
        </div>

        {checking && <div className="setup__check" ref={checkPanel}>
          <p role="status">{check.token ? "Check complete. Start your match below." : "Several matches started recently. Complete this check or wait a minute and try again."}</p>
          <div ref={check.box} />
          {check.error && <p className="setup__error" role="alert">{check.error}</p>}
          {!check.token && <button className="btn btn--ghost btn--small" onClick={() => setChecking(false)}>Try later</button>}
        </div>}
        {error && <p className="setup__error" role="alert">{error}</p>}
        <div className="setup__launch">
          <div role="status">
            {problem ? <strong className="setup__error">{problem}</strong> : <>
              <strong>{online ? `You: ${FACTIONS[mine].short}` : `${factions.length} factions`}
                {ai.length > 0 && ` · ${ai.length} AI`}
                {invites > 0 && ` · ${invites} open ${invites === 1 ? "seat" : "seats"}`}
                {` · ${maxRounds} rounds`}</strong>
              <p className="setup__mode-note">
                {invites ? "Starts when everyone joins." : "Starts immediately."}
                {online && (ai.length ? " Matches with AI are unranked." : callsign ? ` Ranked as ${callsign}.` : " Guests don't appear on the leaderboard.")}
              </p>
            </>}
          </div>
          <button className="btn btn--primary btn--large" onClick={launch} disabled={busy || !!problem || (checking && !check.token)}>
            {busy ? "Creating match..." : problem ? "Start match" : invites ? "Create match and get code" :
              online ? `Start against ${ai.length} AI ${ai.length === 1 ? "commander" : "commanders"}` :
              mode === "hotseat" ? "Start pass and play" : "Start sandbox"}
          </button>
        </div>
        <footer className="setup__foot">
          <button className="btn btn--ghost" onClick={props.onBack}>Back</button>
          <button className="btn btn--ghost" onClick={props.onDisplay}>Display and accessibility</button>
        </footer>
        <SiteFooter />
      </div>
    </div>
  );
}
