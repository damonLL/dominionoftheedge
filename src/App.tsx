import { useCallback, useEffect, useRef, useState } from "react";
import type { StarMap } from "../engine";
import { api, seats, type SavedSeat } from "./api";
import { loadAccount, useAccount } from "./account";
import { recordPageLoad } from "./trace";
import { TitleScreen } from "./components/TitleScreen";
import { Tournaments } from "./components/Tournaments";
import { SetupScreen, type SetupResult } from "./components/SetupScreen";
import { MatchScreen } from "./components/MatchScreen";
import { JoinScreen } from "./components/JoinScreen";
import { RulesModal } from "./components/RulesModal";
import { DisplaySettings } from "./components/DisplaySettings";
import { FieldManual } from "./components/FieldManual";
import { SignUpDialog } from "./components/SignUpDialog";
import { LeaderboardDialog } from "./components/LeaderboardDialog";
import { AccountDialog } from "./components/AccountDialog";
import { PrivacyDialog } from "./components/PrivacyDialog";
import { EmailLinkScreen } from "./components/EmailLinkScreen";
import { OPEN_PRIVACY } from "./components/About";

type Screen =
  | { kind: "title" }
  | { kind: "tournaments"; id?: string }
  | { kind: "setup" }
  | { kind: "join"; code: string }
  | { kind: "match"; code: string; seat: SavedSeat }
  | { kind: "email"; link: "confirm" | "stop"; token: string };

type Dialog = "signup" | "leaderboard" | "account" | "privacy";

/**
 * /match/CODE opens that match: your seat if this browser has one, otherwise the join screen.
 * Chapter 3: /email/confirm and /email/stop are the links in emails, and /privacy opens the privacy note.
 */
function screenFromUrl(): Screen {
  const bracket = location.pathname.match(/^\/tournaments(?:\/([a-f0-9-]+))?\/?$/i);
  if (bracket) return { kind: "tournaments", id: bracket[1] };
  const link = location.pathname.match(/^\/email\/(confirm|stop)\/?$/);
  const token = new URLSearchParams(location.search).get("token");
  if (link && token) return { kind: "email", link: link[1] as "confirm" | "stop", token };
  const m = location.pathname.match(/^\/match\/([A-Za-z0-9]{6})\/?$/);
  if (!m) return { kind: "title" };
  const code = m[1]!.toUpperCase();
  const seat = seats.get(code);
  return seat ? { kind: "match", code, seat } : { kind: "join", code };
}

function go(path: string): void {
  if (location.pathname !== path) history.pushState(null, "", path);
}

export function App() {
  const [map, setMap] = useState<StarMap | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [screen, setScreen] = useState<Screen>(screenFromUrl);
  const [showRules, setShowRules] = useState(false);
  const [showDisplay, setShowDisplay] = useState(false);
  const openDisplay = () => setShowDisplay(true);
  // Which chapter the Field Manual is open at, or null when it's closed.
  const [manual, setManual] = useState<number | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(() => (location.pathname === "/privacy" ? "privacy" : null));
  const account = useAccount();
  const siteKey = account.turnstileSiteKey;
  const openSignUp = siteKey && !account.player ? () => setDialog("signup") : null;
  const openLeaderboard = () => setDialog("leaderboard");
  const openAccount = () => setDialog("account");
  const openPrivacy = useCallback(() => setDialog("privacy"), []);
  const closeDialog = useCallback(() => {
    setDialog(null);
    if (location.pathname === "/privacy") go("/");
  }, []);

  // The Privacy link in every footer asks for the dialog with an event, so it opens over whatever screen you're on.
  useEffect(() => {
    window.addEventListener(OPEN_PRIVACY, openPrivacy);
    return () => window.removeEventListener(OPEN_PRIVACY, openPrivacy);
  }, [openPrivacy]);

  // React's StrictMode runs effects twice in development; only load once.
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    recordPageLoad();
    void loadAccount();
    api.getMap().then(
      (res) => setMap(res.map),
      (err: unknown) => setMapError(err instanceof Error ? err.message : String(err)),
    );
  }, []);

  // The back and forward buttons move between the title screen and match links.
  useEffect(() => {
    const onPop = () => setScreen(screenFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const closeManual = useCallback(() => setManual(null), []);

  // Every match, even one played on a single device, lives in its own Durable Object.
  const launch = async (r: SetupResult) => {
    const online = r.mode === "online";
    // Online, the other people choose their own names when they join. AI seats are named here.
    const named = online ? [r.creatorFaction, ...r.ai] : r.factions;
    const res = await api.createMatch({
      turnstile: r.turnstile,
      mode: online ? "online" : "local",
      factions: r.factions,
      maxRounds: r.maxRounds,
      commanders: Object.fromEntries(named.map((f) => [f, r.commanders[f]])),
      creatorFaction: online ? r.creatorFaction : undefined,
      deadlineMinutes: online && r.deadlineMinutes ? r.deadlineMinutes : undefined,
      ai: r.ai.length ? r.ai : undefined,
    });
    const seat: SavedSeat = { token: res.token, play: r.mode };
    seats.set(res.code, seat);
    go(`/match/${res.code}`);
    setScreen({ kind: "match", code: res.code, seat });
  };

  const tournaments = (id?: string) => {
    go(id ? `/tournaments/${id}` : "/tournaments");
    setScreen({ kind: "tournaments", id });
  };

  const quit = () => {
    if (screen.kind === "match" && screen.seat.tournamentId) return tournaments(screen.seat.tournamentId);
    go("/");
    setScreen({ kind: "setup" });
  };

  return (
    <>
      <div className="grain" aria-hidden="true" />
      <div className="scanlines" aria-hidden="true" />
      {screen.kind === "title" && (
        <TitleScreen
          ready={!!map}
          onStart={() => setScreen({ kind: "setup" })}
          onTournaments={() => tournaments()}
          onRules={() => setShowRules(true)}
          onDisplay={openDisplay}
          onManual={setManual}
          onSignUp={openSignUp}
          onLeaderboard={openLeaderboard}
          onAccount={openAccount}
        />
      )}
      {screen.kind === "tournaments" && (
        <Tournaments key={screen.id ?? "list"} id={screen.id} onSelect={tournaments} onSignUp={openSignUp}
          onHome={() => { go("/"); setScreen({ kind: "title" }); }}
          onPlay={(code, token) => {
            const seat: SavedSeat = { token, play: "online", tournamentId: screen.id };
            seats.set(code, seat);
            go(`/match/${code}`);
            setScreen({ kind: "match", code, seat });
          }} />
      )}
      {screen.kind === "email" && (
        <EmailLinkScreen
          kind={screen.link}
          token={screen.token}
          onPrivacy={openPrivacy}
          onDone={() => {
            go("/");
            setScreen({ kind: "title" });
          }}
        />
      )}
      {screen.kind === "setup" && (
        <SetupScreen
          siteKey={siteKey}
          callsign={account.player?.callsign ?? null}
          onLaunch={launch}
          onBack={() => setScreen({ kind: "title" })}
          onDisplay={openDisplay}
        />
      )}
      {screen.kind === "join" && (
        <JoinScreen
          code={screen.code}
          callsign={account.player?.callsign ?? null}
          onJoined={(token) => {
            const seat: SavedSeat = { token, play: "online" };
            seats.set(screen.code, seat);
            setScreen({ kind: "match", code: screen.code, seat });
          }}
          onBack={() => {
            go("/");
            setScreen({ kind: "title" });
          }}
        />
      )}
      {screen.kind === "match" && map && (
        <MatchScreen
          key={screen.code}
          map={map}
          code={screen.code}
          seat={screen.seat}
          onDisplay={openDisplay}
          onManual={setManual}
          onLeaderboard={openLeaderboard}
          onQuit={quit}
        />
      )}
      {showRules && <RulesModal onClose={() => setShowRules(false)} />}
      {showDisplay && <DisplaySettings onClose={() => setShowDisplay(false)} />}
      {manual !== null && <FieldManual initial={manual} onClose={closeManual} />}
      {dialog === "signup" && siteKey && <SignUpDialog siteKey={siteKey} onClose={closeDialog} />}
      {dialog === "leaderboard" && <LeaderboardDialog onClose={closeDialog} onSignUp={openSignUp} />}
      {dialog === "account" && <AccountDialog onClose={closeDialog} onPrivacy={openPrivacy} />}
      {dialog === "privacy" && <PrivacyDialog onClose={closeDialog} />}
      {mapError && (
        <div className="toast toast--fixed" role="alert">
          <strong>Couldn't reach the Worker.</strong> {mapError}
        </div>
      )}
    </>
  );
}
