// Browser-side API client. Each call is timed and recorded for the
// "Under the hood" panel.

import type {
  ApiError,
  ConfirmEmailResponse,
  DoneResponse,
  EmailResponse,
  HistoryResponse,
  LeaderboardResponse,
  MapResponse,
  MeResponse,
  ServerTrace,
  SignOutResponse,
  SignUpRequest,
  SignUpResponse,
} from "../shared/api";
import type { CreateMatchRequest, CreateMatchResponse, JoinRequest, JoinResponse, LobbyResponse } from "../shared/match";
import { recordTrace } from "./trace";
import type { TournamentList, TournamentResponse } from "../shared/tournament";

export class MatchCheckRequired extends Error {}

async function call<T extends { trace: ServerTrace }>(method: "GET" | "POST" | "DELETE", path: string, body?: unknown): Promise<T> {
  const started = performance.now();
  let status: number | null = null;
  // Tokens in a query string are left out of the Signal log.
  const shown = path.replace(/token=[^&]+/, "token=…");
  try {
    const res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    status = res.status;
    const json = (await res.json()) as T | ApiError;
    if (path === "/api/matches" && res.status === 403 && "check" in json && json.check === "match") {
      throw new MatchCheckRequired("Complete the check to start another match.");
    }
    if (!res.ok || "error" in json) {
      throw new Error("error" in json ? json.error : `HTTP ${res.status}`);
    }
    recordTrace({
      method,
      path: shown,
      status,
      clientMs: performance.now() - started,
      server: json.trace,
      steps: [],
      sent: body,
      // The trace is shown separately, so leave it out of the response body.
      received: { ...json, trace: undefined },
    });
    return json;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    recordTrace({ method, path: shown, status, clientMs: performance.now() - started, server: null, steps: [], error: message, sent: body });
    throw err;
  }
}

export const api = {
  tournaments: () => call<TournamentList>("GET", "/api/tournaments"),
  tournament: (id: string, enter = false) => call<TournamentResponse>(enter ? "POST" : "GET", `/api/tournaments/${id}`),
  getMap: () => call<MapResponse>("GET", "/api/map"),
  createMatch: (req: CreateMatchRequest) => call<CreateMatchResponse>("POST", "/api/matches", req),
  getLobby: (code: string) => call<LobbyResponse>("GET", `/api/matches/${code}`),
  joinMatch: (code: string, req: JoinRequest) => call<JoinResponse>("POST", `/api/matches/${code}/join`, req),
  // Chapter 2. The session is an HttpOnly cookie: the browser sends it with each of these,
  // and no script on the page can read it.
  me: () => call<MeResponse>("GET", "/api/me"),
  signUp: (req: SignUpRequest) => call<SignUpResponse>("POST", "/api/players", req),
  signOut: () => call<SignOutResponse>("DELETE", "/api/session"),
  leaderboard: () => call<LeaderboardResponse>("GET", "/api/leaderboard"),
  myMatches: () => call<HistoryResponse>("GET", "/api/me/matches"),
  // Chapter 3.
  setEmail: (email: string, turnstile: string) => call<EmailResponse>("POST", "/api/me/email", { email, turnstile }),
  removeEmail: () => call<EmailResponse>("DELETE", "/api/me/email"),
  confirmEmail: (token: string) => call<ConfirmEmailResponse>("POST", "/api/email/confirm", { token }),
  unsubscribe: (token: string) => call<DoneResponse>("POST", `/api/email/unsubscribe?token=${encodeURIComponent(token)}`),
  deletePlayer: () => call<DoneResponse>("DELETE", "/api/me"),
};

/** Chapter 3: where a finished match's replay can be downloaded, straight from R2 through the Worker. */
export const replayUrl = (code: string) => `/api/matches/${code}/replay`;

/** Seat tokens are kept in this browser so a reload reconnects to the same seat. */
export interface SavedSeat {
  tournamentId?: string;
  token: string;
  /** How this device plays the match. The server only knows "local" or "online". */
  play: "online" | "hotseat" | "sandbox";
}

export const seats = {
  get: (code: string): SavedSeat | null => {
    try {
      const saved = JSON.parse(localStorage.getItem(`doe:seat:${code}`) ?? "null") as SavedSeat | null;
      return saved && typeof saved.token === "string" ? saved : null;
    } catch {
      return null;
    }
  },
  set: (code: string, seat: SavedSeat) => {
    try {
      localStorage.setItem(`doe:seat:${code}`, JSON.stringify(seat));
    } catch {
      // Private browsing can block storage; the seat still works until the tab closes.
    }
  },
};
