// Chapter 1: one Durable Object per match.
//
// Every request for a match code reaches this same instance, wherever in the
// world it comes from, so there is exactly one copy of the game and it lives
// here. Browsers send only their own orders. The rules are in match-logic.ts;
// this class loads the match, applies the rules, saves the result and keeps
// every player's WebSocket up to date.

import { DurableObject } from "cloudflare:workers";
import { FACTIONS, MAPS, type FactionId, type StarMap } from "../engine";
import type { CreateMatchRequest, LobbyView, MatchView, ServerMessage, ViewReason } from "../shared/match";
import type { Player, TraceStep } from "../shared/api";
import {
  MatchError,
  claimSeat,
  factionsFor,
  lobbyView,
  lockOrders,
  newMatch,
  unlockOrders,
  viewFor,
  waitingOn,
  type MatchRecord,
} from "./match-logic";
import { clientMessageSchema } from "./schemas";
import { Tracer } from "./trace";
import { randomToken, sha256 } from "./crypto";
import { recordResult } from "./history";

/** Kept on each WebSocket so it survives hibernation (max 16 KB). */
interface Attachment {
  you: FactionId[];
}

export type RpcResult<T> = ({ ok: true; steps: TraceStep[] } & T) | { ok: false; status: 400 | 404 | 409; error: string };

const STORAGE_KEY = "match";

export class Match extends DurableObject<Env> {
  /** In-memory copy of what's in storage. Always written to storage first. */
  #match: MatchRecord | null = null;

  // #region snippet:do-load
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Runs again every time the object wakes from hibernation, so keep it small:
    // one read, and nothing else can run until it finishes.
    ctx.blockConcurrencyWhile(async () => {
      this.#match = (await ctx.storage.get<MatchRecord>(STORAGE_KEY)) ?? null;
    });
  }
  // #endregion

  // --- RPC methods, called by the Worker in worker/index.ts --------------------

  // Each method does its async work (hashing) first, then reads this.#match,
  // checks it and saves with no await in between. Another call can only run
  // at an await, so it can never act on a copy that's about to change.

  // #region snippet:do-create
  /** `map` is the published map the Worker read from KV. The match keeps this copy for its whole life. */
  async create(
    req: CreateMatchRequest,
    code: string,
    map: StarMap,
    player: Player | null,
  ): Promise<RpcResult<{ token: string; view: MatchView }>> {
    const token = randomToken();
    const hash = await sha256(token);
    if (this.#match) return { ok: false, status: 409, error: "That match code is taken" };
    const steps: TraceStep[] = [];
    try {
      const match = newMatch(map, req, code, hash, Date.now(), player);
      steps.push({ service: "Durable Object", label: `Created match ${code}`, detail: `${match.mode} match, ${match.seats.length} seats` });
      await this.#save(match, steps);
      log({ event: "match_created", code, mode: match.mode, factions: match.state.factions });
      return { ok: true, steps, token, view: viewFor(match, match.tokens[0]!.factions, new Set()) };
    } catch (err) {
      return failure(err);
    }
  }
  // #endregion

  // #region snippet:do-join
  async join(faction: FactionId, commander: string, player: Player | null): Promise<RpcResult<{ token: string }>> {
    const token = randomToken();
    const hash = await sha256(token);
    const m = this.#match;
    if (!m) return { ok: false, status: 404, error: "No match with that code" };
    const steps: TraceStep[] = [];
    try {
      const match = claimSeat(m, faction, commander, hash, Date.now(), player);
      steps.push({ service: "Durable Object", label: `Seated ${FACTIONS[faction].short}`, detail: "stored a hash of the new seat token" });
      await this.#save(match, steps);
      log({ event: "seat_joined", code: match.code, faction });
      this.#broadcast("joined", new Tracer(null).finish());
      return { ok: true, steps, token };
    } catch (err) {
      return failure(err);
    }
  }
  // #endregion

  async lobby(): Promise<LobbyView | null> {
    return this.#match ? lobbyView(this.#match) : null;
  }

  // --- WebSockets (Hibernation API) -------------------------------------------

  // #region snippet:do-accept
  /** The Worker forwards the WebSocket upgrade here after checking the request. */
  override async fetch(request: Request): Promise<Response> {
    const hash = await sha256(new URL(request.url).searchParams.get("token") ?? "");
    const m = this.#match;
    if (!m) return Response.json({ error: "No match with that code" }, { status: 404 });

    const you = factionsFor(m, hash);
    if (you.length === 0) return Response.json({ error: "That seat token isn't valid for this match" }, { status: 403 });

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    // acceptWebSocket (not server.accept()) lets this object hibernate while the
    // socket stays open. The attachment, which survives hibernation, records the seat.
    this.ctx.acceptWebSocket(server, you);
    server.serializeAttachment({ you } satisfies Attachment);

    const trace = new Tracer(request);
    trace.step("Durable Object", `Accepted a WebSocket for ${you.map((f) => FACTIONS[f].short).join(", ")}`, `match ${m.code}, hibernation API`);
    this.#send(server, {
      type: "view",
      reason: "welcome",
      view: viewFor(m, you, this.#connected()),
      map: this.#map(m.state.mapId),
      trace: trace.finish(),
    });
    this.#broadcast("presence", new Tracer(null).finish(), server);
    // If recording a finished match failed earlier, try again now that the object is awake.
    if (this.#needsRecording()) this.ctx.waitUntil(this.#record(new Tracer(null)));
    return new Response(null, { status: 101, webSocket: client });
  }
  // #endregion

  // #region snippet:do-message
  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const trace = new Tracer(null);
    const m = this.#match;
    if (!m) return;
    const { you } = ws.deserializeAttachment() as Attachment;

    let message;
    try {
      const parsed = clientMessageSchema.safeParse(JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)));
      if (!parsed.success) throw new MatchError("That message isn't one the match understands");
      message = parsed.data;
    } catch (err) {
      return this.#send(ws, { type: "error", message: err instanceof MatchError ? err.message : "Messages must be JSON", trace: trace.finish() });
    }

    const who = you.map((f) => FACTIONS[f].short).join(", ");
    trace.step("Durable Object", `Received "${message.type}" from ${who}`, `woke match ${m.code}`);

    try {
      if (message.type === "lock") {
        const map = this.#map(m.state.mapId);
        const { match, resolved } = trace.time(
          "Engine",
          `Sealed orders for round ${m.state.round}`,
          () => lockOrders(map, m, you, message.submissions, Date.now()),
          (r) => (r.resolved ? `${r.match.last!.report.events.length} events` : `waiting on ${waitingOn(r.match).length} more`),
        );
        await this.#save(match, trace);
        if (resolved) {
          log({ event: "round_resolved", code: match.code, round: m.state.round, finished: match.state.status === "finished" });
          if (this.#needsRecording()) await this.#record(trace);
          this.#broadcast("resolved", trace.finish());
        } else {
          this.#broadcast("locked", trace.finish());
        }
      } else {
        const match = unlockOrders(m, you, message.faction, Date.now());
        await this.#save(match, trace);
        this.#broadcast("unlocked", trace.finish());
      }
    } catch (err) {
      if (!(err instanceof MatchError)) throw err;
      this.#send(ws, { type: "error", message: err.message, trace: trace.finish() });
    }
  }
  // #endregion

  override async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    // Finish the closing handshake. The runtime may already have replied, so ignore errors.
    try {
      if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) ws.close(code, reason);
      else ws.close();
    } catch {
      // already closed
    }
    this.#broadcast("presence", new Tracer(null).finish(), ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.#broadcast("presence", new Tracer(null).finish(), ws);
  }

  // --- Helpers ----------------------------------------------------------------

  /** The match's own copy of its map. Matches from before Chapter 2 don't have one and use the bundled map. */
  #map(id: string): StarMap {
    const map = this.#match?.map ?? MAPS[id];
    if (!map) throw new MatchError(`Unknown map ${id}`);
    return map;
  }

  #needsRecording(): boolean {
    const m = this.#match;
    return Boolean(m && m.mode === "online" && m.state.status === "finished" && !m.recorded);
  }

  // #region snippet:do-record
  /** Writes a finished match to D1 and republishes the leaderboard. Never throws: a failure is retried later. */
  async #record(trace: Tracer): Promise<void> {
    const m = this.#match;
    if (!m) return;
    try {
      await recordResult(this.env, m, trace);
      // D1 isn't this object's storage, so other events may have run during those awaits. Save the latest copy.
      await this.#save({ ...this.#match!, recorded: true }, trace);
      log({ event: "match_recorded", code: m.code });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      trace.step("D1", "Couldn't record the result", `${message}. The object will try again on the next connection.`);
      log({ event: "match_record_failed", code: m.code, message });
    }
  }
  // #endregion

  // #region snippet:do-save
  /** Persist first, then update memory, so a crash can never leave them different. */
  async #save(match: MatchRecord, trace: TraceStep[] | Tracer): Promise<void> {
    const started = performance.now();
    await this.ctx.storage.put(STORAGE_KEY, match);
    this.#match = match;
    const step = { service: "Storage", label: "Saved the match", ms: performance.now() - started, detail: "Durable Object storage (SQLite)" };
    if (trace instanceof Tracer) trace.add([step]);
    else trace.push(step);
  }
  // #endregion

  /** Seats with at least one open socket. */
  #connected(except?: WebSocket): Set<FactionId> {
    const seats = new Set<FactionId>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== WebSocket.OPEN) continue;
      for (const f of (ws.deserializeAttachment() as Attachment).you) seats.add(f);
    }
    return seats;
  }

  // #region snippet:do-broadcast
  /** Sends every connected player their own view: nobody sees another seat's sealed orders. */
  #broadcast(reason: ViewReason | "resolved", trace: ReturnType<Tracer["finish"]>, except?: WebSocket): void {
    const m = this.#match;
    if (!m) return;
    const connected = this.#connected(except);
    const sockets = this.ctx.getWebSockets().filter((ws) => ws !== except && ws.readyState === WebSocket.OPEN);
    const withFanout = {
      ...trace,
      steps: [...trace.steps, { service: "Durable Object", label: `Sent an update to ${sockets.length} ${sockets.length === 1 ? "socket" : "sockets"}` }],
    };
    for (const ws of sockets) {
      const view = viewFor(m, (ws.deserializeAttachment() as Attachment).you, connected);
      this.#send(ws, reason === "resolved" ? { type: "resolved", view, trace: withFanout } : { type: "view", reason, view, trace: withFanout });
    }
  }
  // #endregion

  #send(ws: WebSocket, message: ServerMessage): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      // The socket closed between the check and the send; webSocketClose will tidy up.
    }
  }
}

function failure(err: unknown): { ok: false; status: 400; error: string } {
  if (err instanceof MatchError) return { ok: false, status: 400, error: err.message };
  throw err;
}

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify(fields));
}
