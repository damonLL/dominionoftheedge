// Chapter 1: one Durable Object per match.
//
// Every request for a match code reaches this same instance, wherever in the
// world it comes from, so there is exactly one copy of the game and it lives
// here. Browsers send only their own orders. The rules are in match-logic.ts;
// this class loads the match, applies the rules, saves the result and keeps
// every player's WebSocket up to date.
//
// Chapter 3 adds play by mail: an alarm resolves each round at its deadline,
// turn reports go out through a queue, replies to them arrive as emailed
// orders, and a finished match is archived to R2.
//
// Chapter 4 adds AI commanders. Each round the object briefs one Agent per AI
// seat (worker/commander.ts) and carries on; the Agents send their orders back
// through aiOrders(). The same alarm makes sure no round waits on them for long.

import { DurableObject } from "cloudflare:workers";
import { getAgentByName } from "agents";
import { FACTIONS, FACTION_IDS, MAPS, activeFactions, type FactionId, type GameState, type Order, type RoundReport, type StarMap } from "../engine";
import type { CreateMatchRequest, LobbyView, MatchView, ResolveCause, ServerMessage, ViewReason } from "../shared/match";
import type { Player, TraceStep } from "../shared/api";
import {
  MatchError,
  aiFactions,
  briefingFor,
  claimSeat,
  factionsFor,
  lobbyView,
  lockOrders,
  newMatch,
  newDuel,
  openDuel,
  type Duel,
  postMessage,
  reportSeats,
  resolveAtDeadline,
  sealForSilentCommanders,
  statusOf,
  unlockOrders,
  viewFor,
  waitingOn,
  wakeAt,
  type MatchRecord,
} from "./match-logic";
import { commanderName } from "./commander-logic";
import { clientMessageSchema } from "./schemas";
import { Tracer } from "./trace";
import { mailToken, randomToken, sha256 } from "./crypto";
import { recordResult } from "./history";
import { buildReplay, storeReplay } from "./archive";
import { queueMail, type MailMessage } from "./mail";
import { replyAddress, type EmailOrdersResult } from "./inbox";
import { parseOrders } from "./orders-text";
import { receipt, turnReport, utc, type EmailContent } from "./reports";
import { SQL } from "./sql";
import { writeOrders } from "./analytics";
import { countGuard, expiresAt, messageWindow, socketToken, type Budget, type MessageWindow } from "./defence";

/** Kept on each WebSocket so it survives hibernation (max 16 KB). */
interface Attachment {
  you: FactionId[];
  window?: MessageWindow;
}

export type RpcResult<T> = ({ ok: true; steps: TraceStep[] } & T) | { ok: false; status: 400 | 404 | 409; error: string };

const STORAGE_KEY = "match";
/** Chapter 3: the board before round 1, and each round's report, for the replay. */
const INITIAL_KEY = "initial";
const roundKey = (n: number) => `round:${String(n).padStart(3, "0")}`;

/** Chapter 3: a reply address for each faction, in case a new round starts. */
type FreshTokens = Record<FactionId, { token: string; hash: string }>;

async function freshTokens(): Promise<FreshTokens> {
  const out = {} as FreshTokens;
  for (const f of FACTION_IDS) {
    const token = mailToken();
    out[f] = { token, hash: await sha256(token) };
  }
  return out;
}

export class Match extends DurableObject<Env> {
  /** In-memory copy of what's in storage. Always written to storage first. */
  #match: MatchRecord | null = null;
  #retired = false;

  // #region snippet:do-load
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Runs again every time the object wakes from hibernation, so keep it small:
    // one read, and nothing else can run until it finishes.
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get<MatchRecord | "retired">(STORAGE_KEY);
      this.#retired = saved === "retired";
      this.#match = saved && saved !== "retired" ? saved : null;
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
    origin: string,
    budget: Budget,
    ticket: string | null,
  ): Promise<RpcResult<{ token: string; view: MatchView }>> {
    const token = randomToken();
    const hash = await sha256(token);
    const fresh = await freshTokens();
    if (this.#match || this.#retired) return { ok: false, status: 409, error: "That match code is taken" };
    const trace = new Tracer(null);
    try {
      const match = newMatch(map, req, code, hash, Date.now(), player, origin);
      match.budget = budget;
      if (ticket) match.lobbyTicket = ticket;
      const ai = match.seats.filter((s) => s.ai).length;
      trace.step("Durable Object", `Created match ${code}`, `${match.mode} match, ${match.seats.length} seats${ai ? `, ${ai} for AI commanders` : ""}`);
      // Chapter 4: a local match, or an online one where AI commanders fill every other seat, starts now.
      if (statusOf(match) === "playing") await this.#newRound(match, trace, fresh, null, { [INITIAL_KEY]: match.state });
      else await this.#save(match, trace, { [INITIAL_KEY]: match.state });
      log({ event: "match_created", code, mode: match.mode, factions: match.state.factions, deadline: match.deadline?.minutes ?? null, ai });
      return { ok: true, steps: trace.finish().steps, token, view: viewFor(this.#match!, match.tokens[0]!.factions, new Set()) };
    } catch (err) {
      return failure(err);
    }
  }
  // #endregion

  async startDuel(input: Duel): Promise<boolean> {
    const fresh = await freshTokens();
    if (this.#retired) return false;
    if (this.#match) {
      const t = this.#match.tournament;
      return t?.id === input.id && t.stage === input.stage && t.slot === input.slot;
    }
    const match = newDuel(input, Date.now());
    await this.#newRound(match, new Tracer(null), fresh, null, { [INITIAL_KEY]: match.state });
    return true;
  }

  async duelResult(id: string): Promise<FactionId[] | null> {
    const m = this.#match;
    return m?.tournament?.id === id && m.state.status === "finished" ? m.state.winners : null;
  }

  // #region snippet:do-join
  async join(faction: FactionId, commander: string, player: Player | null): Promise<RpcResult<{ token: string }>> {
    const token = randomToken();
    const hash = await sha256(token);
    const fresh = await freshTokens();
    const m = this.#match;
    if (!m) return { ok: false, status: 404, error: "No match with that code" };
    const trace = new Tracer(null);
    try {
      if (m.tournament) {
        await this.#save(openDuel(m, faction, player?.id, hash), trace);
        trace.step("Durable Object", "Opened your tournament seat", FACTIONS[faction].short);
        return { ok: true, steps: trace.finish().steps, token };
      }
      const match = claimSeat(m, faction, commander, hash, Date.now(), player);
      trace.step("Durable Object", `Seated ${FACTIONS[faction].short}`, "stored a hash of the new seat token");
      // Chapter 3: taking the last seat starts round 1, with its deadline and turn reports.
      if (statusOf(match) === "playing") {
        delete match.lobbyTicket;
        await this.#newRound(match, trace, fresh, null);
        if (m.lobbyTicket) this.ctx.waitUntil(this.#releaseLobby(m.lobbyTicket));
      } else {
        await this.#save(match, trace);
        this.#broadcast({ reason: "joined" }, new Tracer(null).finish());
      }
      log({ event: "seat_joined", code: match.code, faction });
      return { ok: true, steps: trace.finish().steps, token };
    } catch (err) {
      return failure(err);
    }
  }
  // #endregion

  async lobby(): Promise<LobbyView | null> {
    return this.#match ? lobbyView(this.#match) : null;
  }

  // #region snippet:do-email
  /**
   * Chapter 3: a reply to a turn report, passed on by the Worker's email() handler.
   * The token in the reply address says which seat and round it's for; the sender
   * has to be that seat's confirmed address. Returns the receipt to send back.
   */
  async ordersByEmail(input: { token: string; from: string; subject: string; text: string; steps: TraceStep[] }): Promise<EmailOrdersResult> {
    const fresh = await freshTokens();
    const hash = await sha256(input.token);
    const found = this.#match?.mail?.find((t) => t.hash === hash);
    const playerId = found && this.#match?.seats.find((s) => s.faction === found.faction)?.playerId;
    if (!found || !playerId) return { ok: false, reason: "There's no commander at this address" };
    // Email can be forwarded, so the address alone isn't enough: it has to come from the confirmed address.
    const known = await this.env.DB.prepare(SQL.confirmedSender).bind(playerId, input.from).first();
    if (!known) return { ok: false, reason: "This address only takes orders from the commander it was sent to" };

    // No awaits from here until the save, so the match can't change while we work on it.
    const m = this.#match!;
    const faction = found.faction;
    const answer = (content: EmailContent): EmailOrdersResult => ({ ok: true, playerId, origin: m.origin ?? "", receipt: content });
    const base = { code: m.code, round: m.state.round, subject: input.subject };
    if (m.state.status === "finished") return answer(receipt({ ...base, note: `Match ${m.code} is over, so there are no more orders to give.` }));
    if (found.round !== m.state.round) {
      return answer(
        receipt({ ...base, note: `That was a reply to the round ${found.round} report, and match ${m.code} is on round ${m.state.round} now. Nothing from it was used: reply to the newest report instead.` }),
      );
    }
    if (!activeFactions(m.state).includes(faction)) return answer(receipt({ ...base, note: "Your faction is out of the game, so there are no orders to give." }));

    const map = this.#map(m.state.mapId);
    const parsed = parseOrders(map, m.state, faction, input.text);
    if (parsed.problems.length) return answer(receipt({ ...base, problems: parsed.problems }));

    const trace = new Tracer(null);
    trace.add(input.steps);
    trace.step("D1", "Checked the sender", "it's the confirmed address for that seat");
    trace.step("Durable Object", `Read ${parsed.orders.length} orders for ${FACTIONS[faction].short} from the email`, parsed.understood.join("; ") || "hold all");
    const { match, resolved } = lockOrders(map, m, [faction], { [faction]: parsed.orders }, Date.now());
    if (resolved) await this.#newRound(match, trace, fresh, "email");
    else {
      await this.#save(match, trace);
      this.#broadcast({ reason: "email" }, trace.finish());
    }
    log({ event: "orders_by_email", code: m.code, faction, resolved });
    return answer(receipt({ ...base, understood: parsed.understood, resolved, deadline: m.deadline?.at ?? null }));
  }
  // #endregion

  // #region snippet:do-ai-orders
  /**
   * Chapter 4: an AI commander's orders, from its Agent. They go through the same
   * lockOrders() as everyone's, after two checks: the seat still belongs to an AI
   * commander (its person may have come back), and the round hasn't moved on.
   */
  async aiOrders(input: { faction: FactionId; round: number; orders: Order[]; message: string; steps: TraceStep[]; planner?: "ai" | "rules" }): Promise<{ ok: boolean; reason?: string }> {
    const fresh = await freshTokens();
    const m = this.#match;
    if (!m) return { ok: false, reason: "no such match" };
    const { faction } = input;
    if (statusOf(m) !== "playing" || m.state.round !== input.round) return { ok: false, reason: `the match is on round ${m.state.round}` };
    if (!aiFactions(m).includes(faction)) return { ok: false, reason: "a person commands that seat now" };
    if (m.orders[faction]) return { ok: false, reason: "orders for that seat are already sealed" };

    const trace = new Tracer(null);
    trace.add(input.steps);
    const map = this.#map(m.state.mapId);
    // Post the commander's message first, so it belongs to the round it was written in.
    // A message the channel refuses doesn't hold up the orders.
    let spoken = m;
    if (input.message) {
      try {
        spoken = postMessage(m, [faction], faction, input.message, Date.now(), "ai");
      } catch (err) {
        trace.step("Durable Object", "Left out the AI commander's message", err instanceof Error ? err.message : String(err));
      }
    }
    const { match, resolved } = lockOrders(map, spoken, [faction], { [faction]: input.orders }, Date.now(), "ai", input.planner);
    trace.step("Durable Object", `Sealed orders from the ${FACTIONS[faction].short} AI commander`, resolved ? "they were the last ones in" : `waiting on ${waitingOn(match).length} more`);
    if (resolved) await this.#newRound(match, trace, fresh, "ai");
    else {
      await this.#save(match, trace);
      this.#broadcast({ reason: "ai" }, trace.finish());
    }
    log({ event: "ai_orders", code: m.code, faction, round: input.round, resolved });
    return { ok: true };
  }
  // #endregion

  // --- Alarms (Chapter 3) -------------------------------------------------------

  async #releaseLobby(ticket: string) {
    try {
      await this.env.DB.prepare(SQL.releaseLobby).bind(ticket).run();
    } catch {
      log({ event: "lobby_release_deferred" }); // The next reservation clears expired tickets.
    }
  }

  // Retain the code only. Old links and Agent journals must never point to another game.
  async #retire(m: MatchRecord) {
    const keys = [INITIAL_KEY, ...Array.from({ length: m.state.round }, (_, i) => roundKey(i + 1))];
    await Promise.all([this.ctx.storage.put(STORAGE_KEY, "retired"), this.ctx.storage.delete(keys), this.ctx.storage.deleteAlarm()]);
    this.#match = null;
    this.#retired = true;
    for (const ws of this.ctx.getWebSockets()) if (ws.readyState === WebSocket.OPEN) ws.close(4001, "This inactive match expired.");
    if (m.lobbyTicket) await this.#releaseLobby(m.lobbyTicket);
    const event = statusOf(m) === "lobby" ? "lobby_expired" : "game_expired";
    countGuard(this.env, event);
    log({ event });
  }

  // #region snippet:do-alarm
  /**
   * Runs when the alarm set by #save goes off, even if nobody has been connected
   * for days. If an alarm throws, Cloudflare retries it, so this has to be safe
   * to run twice: an alarm for a round that already resolved finds nothing to do.
   */
  override async alarm(): Promise<void> {
    const fresh = await freshTokens();
    const m = this.#match;
    if (!m) return;
    if (m.tournament?.notifyAt) return this.#notify(new Tracer(null));
    const expiry = expiresAt(m);
    if (expiry !== null && Date.now() >= expiry) return this.#retire(m);
    const map = this.#map(m.state.mapId);
    const now = Date.now();

    // Chapter 4: AI commanders that haven't answered in time get the rules commander's orders.
    const silent = sealForSilentCommanders(map, m, now);
    if (silent) {
      const trace = new Tracer(null);
      if (silent.sealed.length) {
        const who = silent.sealed.map((f) => FACTIONS[f].short).join(", ");
        trace.step("Alarm", "Stopped waiting for the AI commanders", `nothing from ${who}, so the rules commander gave their orders`);
        log({ event: "ai_timeout", code: m.code, round: m.state.round, factions: silent.sealed });
      }
      if (silent.resolved) return this.#newRound(silent.match, trace, fresh, "ai");
      // Saving moves the alarm on to the round's deadline, if there is one.
      await this.#save(silent.match, trace);
      if (silent.sealed.length) this.#broadcast({ reason: "ai" }, trace.finish());
      return;
    }

    const due = resolveAtDeadline(map, m, now);
    if (!due) {
      // An alarm for an older time: make sure the current one is set, then sleep again.
      const at = wakeAt(m);
      if (at) await this.ctx.storage.setAlarm(at);
      return;
    }
    const trace = new Tracer(null);
    const late = due.missing.map((f) => FACTIONS[f].short).join(", ");
    trace.step("Alarm", `Round ${m.state.round}'s deadline passed`, due.missing.length ? `no orders from ${late}, so their fleets held` : "every order was already in");
    trace.step("Engine", `Resolved round ${m.state.round}`, `${due.match.last!.report.events.length} events`);
    for (const f of due.standIns) trace.step("Durable Object", `An AI commander stands in for ${FACTIONS[f].short}`, "they missed two deadlines in a row; sealing orders takes the seat back");
    log({ event: "round_deadline", code: m.code, round: m.state.round, missing: due.missing, standIns: due.standIns });
    await this.#newRound(due.match, trace, fresh, "deadline");
  }
  // #endregion

  // --- WebSockets (Hibernation API) -------------------------------------------

  // #region snippet:do-accept
  /** The Worker forwards the WebSocket upgrade here after checking the request. */
  override async fetch(request: Request): Promise<Response> {
    const token = socketToken(request);
    if (!token) return Response.json({ error: "Seat required" }, { status: 401 });
    const hash = await sha256(token);
    const m = this.#match;
    if (!m) return Response.json({ error: "No match with that code" }, { status: 404 });

    const you = factionsFor(m, hash);
    if (you.length === 0) return Response.json({ error: "That seat token isn't valid for this match" }, { status: 403 });
    if (this.ctx.getWebSockets(you[0]!).filter((ws) => ws.readyState === WebSocket.OPEN).length >= 5) {
      countGuard(this.env, "socket_full");
      return Response.json({ error: "Close another copy of this match before reconnecting." }, { status: 429 });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    // acceptWebSocket (not server.accept()) lets this object hibernate while the
    // socket stays open. The attachment, which survives hibernation, records the seat.
    this.ctx.acceptWebSocket(server, you);
    server.serializeAttachment({ you } satisfies Attachment);

    const trace = new Tracer(request);
    trace.step("Rate limit", "Checked the connection", "Browser origin, seat and open connections checked before accepting");
    trace.step("Durable Object", `Accepted a WebSocket for ${you.map((f) => FACTIONS[f].short).join(", ")}`, `match ${m.code}, hibernation API`);
    this.#send(server, {
      type: "view",
      reason: "welcome",
      view: viewFor(m, you, this.#connected()),
      map: this.#map(m.state.mapId),
      trace: trace.finish(),
    });
    this.#broadcast({ reason: "presence" }, new Tracer(null).finish(), server);
    // If recording or archiving a finished match failed earlier, try again now that the object is awake.
    if (this.#needsRecording()) this.ctx.waitUntil(this.#record(new Tracer(null)));
    if (this.#needsArchiving()) this.ctx.waitUntil(this.#archive(new Tracer(null)));
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": "doe.v1" } });
  }
  // #endregion

  // #region snippet:do-message
  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const trace = new Tracer(null);
    const attachment = ws.deserializeAttachment() as Attachment;
    const window = messageWindow(attachment.window, Date.now());
    if (!window) {
      countGuard(this.env, "socket_busy");
      ws.close(4013, "Too many messages. Reconnecting shortly.");
      return;
    }
    ws.serializeAttachment({ ...attachment, window });
    if ((typeof raw === "string" ? raw.length : raw.byteLength) > 65536) {
      return this.#send(ws, { type: "error", message: "Message too large", trace: trace.finish() });
    }
    let message;
    try {
      const parsed = clientMessageSchema.safeParse(JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw)));
      if (!parsed.success) throw new MatchError("That message isn't one the match understands");
      message = parsed.data;
    } catch (err) {
      return this.#send(ws, { type: "error", message: err instanceof MatchError ? err.message : "Messages must be JSON", trace: trace.finish() });
    }
    // Sealing orders can start a new round, which needs new reply addresses. Make them
    // before reading the match: hashing is async, and nothing below may await before the save.
    const fresh = message.type === "lock" ? await freshTokens() : null;
    const m = this.#match;
    if (!m) return;
    const { you } = attachment;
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
        if (resolved) {
          log({ event: "round_resolved", code: match.code, round: m.state.round, finished: match.state.status === "finished" });
          await this.#newRound(match, trace, fresh!, "orders");
        } else {
          await this.#save(match, trace);
          this.#broadcast({ reason: "locked" }, trace.finish());
        }
      } else if (message.type === "say") {
        // Chapter 4: the comms channel. Everyone gets the message, AI commanders read it next round.
        const match = postMessage(m, you, message.faction, message.text, Date.now());
        trace.step("Durable Object", `Posted a message from ${FACTIONS[message.faction].short}`, `${match.comms!.at(-1)!.text.length} characters, the last ${match.comms!.length} kept`);
        await this.#save(match, trace);
        this.#broadcast({ reason: "message" }, trace.finish());
      } else {
        const match = unlockOrders(m, you, message.faction, Date.now());
        await this.#save(match, trace);
        this.#broadcast({ reason: "unlocked" }, trace.finish());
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
    this.#broadcast({ reason: "presence" }, new Tracer(null).finish(), ws);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.#broadcast({ reason: "presence" }, new Tracer(null).finish(), ws);
  }

  // --- Helpers ----------------------------------------------------------------

  /** The match's own copy of its map. Matches from before Chapter 2 don't have one and use the bundled map. */
  #map(id: string): StarMap {
    const map = this.#match?.map ?? MAPS[id];
    if (!map) throw new MatchError(`Unknown map ${id}`);
    return map;
  }

  // #region snippet:do-new-round
  /**
   * Chapter 3: a round has started, because the last seat was taken or a round
   * resolved. Save it with its deadline (which sets the alarm), record and archive
   * a finished match, queue the turn reports, then tell everyone.
   */
  async #newRound(match: MatchRecord, trace: Tracer, fresh: FreshTokens, cause: ResolveCause | null, extra?: Record<string, unknown>): Promise<void> {
    const seats = reportSeats(match);
    const round = match.state.round;
    const next: MatchRecord = {
      ...match,
      // This round's reply addresses, plus last round's, so a late reply gets an answer instead of a bounce.
      mail: [...(match.mail ?? []).filter((t) => t.round >= round - 1), ...seats.map((s) => ({ hash: fresh[s.faction].hash, faction: s.faction, round }))],
    };
    const report = cause ? match.last?.report : undefined;
    if (next.tournament && next.state.status === "finished") {
      next.tournament = { ...next.tournament, notifyAt: Date.now() + 60_000 };
    }
    await this.#save(next, trace, { ...extra, ...(report ? { [roundKey(report.round)]: report } : {}) });
    if (report) {
      try {
        const opening = next.state.status === "finished" ? await this.ctx.storage.get<RoundReport>(roundKey(1)) : undefined;
        writeOrders(this.env.ORDERS, next, report, opening);
        trace.step("Analytics Engine", `Sent ${report.orders.length} fleet orders`, opening ? "also sent each opening and its result" : "resolved orders only");
      } catch {
        trace.step("Analytics Engine", "Couldn't send order statistics");
      }
    }
    if (next.state.status === "finished") {
      if (this.#needsRecording()) await this.#record(trace);
      if (this.#needsArchiving()) await this.#archive(trace);
      if (next.tournament) await this.#notify(trace);
    }
    await this.#queueReports(seats, fresh, trace);
    this.#broadcast(cause ? { cause } : { reason: "joined" }, trace.finish());
    // Chapter 4: everyone has the result, so now tell the AI commanders about the new round.
    await this.#briefCommanders(trace);
  }
  // #endregion

  // #region snippet:do-notify
  async #notify(trace: Tracer) {
    const m = this.#match;
    const t = m?.tournament;
    if (!m || !t?.notifyAt) return;
    try {
      const instance = await this.env.TOURNAMENTS.get(t.id);
      await instance.sendEvent({ type: `finished-${m.code}`, payload: { code: m.code } });
      trace.step("Workflows", "Sent the match result", `Stage ${t.stage}, match ${t.slot}`);
    } catch {
      // The deadline alarm now belongs to the notification. The workflow can also read the board on timeout.
      if (Date.now() < t.notifyAt + 5 * 60_000) {
        trace.step("Workflows", "Couldn't signal the bracket", "the alarm will retry");
        await this.ctx.storage.setAlarm(Date.now() + 60_000);
        return;
      }
      log({ event: "bracket_notification_failed", code: m.code });
    }
    await this.#save({ ...this.#match!, tournament: { ...t, notifyAt: undefined } }, trace);
  }
  // #endregion

  // #region snippet:do-brief
  /**
   * Chapter 4: one Agent per AI seat, named after the match and faction, so each
   * commander keeps its own journal for the whole match. brief() only schedules the
   * thinking and returns, so this takes milliseconds, however slow the model is.
   */
  async #briefCommanders(trace: Tracer): Promise<void> {
    const m = this.#match;
    if (!m || statusOf(m) !== "playing") return;
    const factions = aiFactions(m).filter((f) => !m.orders[f]);
    if (factions.length === 0) return;
    const map = this.#map(m.state.mapId);
    const results = await Promise.allSettled(
      factions.map(async (f) => {
        const commander = await getAgentByName(this.env.COMMANDER, commanderName(m.code, f));
        return commander.brief(briefingFor(m, f, map), m.budget);
      }),
    );
    const failed = factions.filter((_, i) => results[i]!.status === "rejected");
    trace.step(
      "Agents SDK",
      `Briefed ${factions.length - failed.length} AI ${factions.length - failed.length === 1 ? "commander" : "commanders"} for round ${m.state.round}`,
      failed.length ? `couldn't reach ${failed.map((f) => FACTIONS[f].short).join(", ")}; the alarm gives their orders if they don't answer` : "each one plans in its own Agent",
    );
    for (const [i, r] of results.entries()) {
      if (r.status === "rejected") log({ event: "ai_brief_failed", code: m.code, faction: factions[i], message: String(r.reason) });
    }
  }
  // #endregion

  /** One turn report per signed-in commander. The queue consumer skips anyone without a confirmed address. */
  async #queueReports(seats: { faction: FactionId; playerId: string }[], fresh: FreshTokens, trace: Tracer): Promise<void> {
    const m = this.#match;
    if (!m || seats.length === 0 || !this.env.EMAIL_DOMAIN) return;
    const map = this.#map(m.state.mapId);
    const finished = m.state.status === "finished";
    const messages: MailMessage[] = seats.map((s) => {
      const replyTo = finished ? null : replyAddress(this.env.EMAIL_DOMAIN, m.code, fresh[s.faction].token);
      return { kind: "report", playerId: s.playerId, origin: m.origin ?? "", replyTo, content: turnReport(m, map, s.faction, replyTo) };
    });
    try {
      await queueMail(this.env, messages, trace, `Queued ${messages.length} ${finished ? "final" : "turn"} ${messages.length === 1 ? "report" : "reports"}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      trace.step("Queues", "Couldn't queue the turn reports", message);
      log({ event: "reports_queue_failed", code: m.code, message });
    }
  }

  #needsRecording(): boolean {
    const m = this.#match;
    return Boolean(m && m.mode === "online" && m.state.status === "finished" && !m.recorded);
  }

  #needsArchiving(): boolean {
    const m = this.#match;
    return Boolean(m && m.state.status === "finished" && !m.archived);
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

  // #region snippet:do-archive
  /** Chapter 3: gathers every round from storage into one replay file in R2. Never throws, like #record. */
  async #archive(trace: Tracer): Promise<void> {
    const m = this.#match;
    if (!m) return;
    try {
      const [initial, rounds] = await Promise.all([
        this.ctx.storage.get<GameState>(INITIAL_KEY),
        this.ctx.storage.list<RoundReport>({ prefix: "round:" }),
      ]);
      await storeReplay(this.env, buildReplay(m, this.#map(m.state.mapId), initial ?? null, [...rounds.values()], m.updatedAt), trace);
      await this.#save({ ...this.#match!, archived: true }, trace);
      log({ event: "match_archived", code: m.code, rounds: rounds.size });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      trace.step("R2", "Couldn't archive the replay", `${message}. The object will try again on the next connection.`);
      log({ event: "match_archive_failed", code: m.code, message });
    }
  }
  // #endregion

  // #region snippet:do-save
  /**
   * Persist first, then update memory, so a crash can never leave them different.
   * Chapter 3: `extra` adds keys (a round's report) and the alarm follows the
   * deadline. There's no await between the writes, so they're committed together.
   */
  async #save(match: MatchRecord, trace: TraceStep[] | Tracer, extra?: Record<string, unknown>): Promise<void> {
    const started = performance.now();
    // Chapter 4: the alarm is for the deadline or the AI commanders' timeout, whichever comes first.
    const before = this.#match ? wakeAt(this.#match) : null;
    const at = wakeAt(match);
    const writes: Promise<unknown>[] = [this.ctx.storage.put({ ...extra, [STORAGE_KEY]: match })];
    if (at !== before) writes.push(at ? this.ctx.storage.setAlarm(at) : this.ctx.storage.deleteAlarm());
    await Promise.all(writes);
    this.#match = match;
    const steps: TraceStep[] = [{ service: "Storage", label: "Saved the match", ms: performance.now() - started, detail: "Durable Object storage (SQLite)" }];
    if (at !== before && at) {
      const why = at === expiresAt(match) ? "retire the match if it stays inactive" :
        at === match.aiDue ? "in case an AI commander doesn't answer by then" : "the object wakes itself then, even if nobody is connected";
      steps.push({ service: "Alarm", label: `Set for ${utc(at)}`, detail: why });
    }
    if (at !== before && !at && before) {
      steps.push({ service: "Alarm", label: "Cancelled", detail: match.state.status === "finished" ? "the match is over" : "every AI commander has answered" });
    }
    if (trace instanceof Tracer) trace.add(steps);
    else trace.push(...steps);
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
  #broadcast(what: { reason: ViewReason } | { cause: ResolveCause }, trace: ReturnType<Tracer["finish"]>, except?: WebSocket): void {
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
      this.#send(ws, "cause" in what ? { type: "resolved", view, cause: what.cause, trace: withFanout } : { type: "view", reason: what.reason, view, trace: withFanout });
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
