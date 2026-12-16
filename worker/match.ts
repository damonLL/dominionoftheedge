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

import { DurableObject } from "cloudflare:workers";
import { FACTIONS, FACTION_IDS, MAPS, activeFactions, type FactionId, type GameState, type RoundReport, type StarMap } from "../engine";
import type { CreateMatchRequest, LobbyView, MatchView, ResolveCause, ServerMessage, ViewReason } from "../shared/match";
import type { Player, TraceStep } from "../shared/api";
import {
  MatchError,
  claimSeat,
  factionsFor,
  lobbyView,
  lockOrders,
  newMatch,
  reportSeats,
  resolveAtDeadline,
  statusOf,
  unlockOrders,
  viewFor,
  waitingOn,
  type MatchRecord,
} from "./match-logic";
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

/** Kept on each WebSocket so it survives hibernation (max 16 KB). */
interface Attachment {
  you: FactionId[];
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
    origin: string,
  ): Promise<RpcResult<{ token: string; view: MatchView }>> {
    const token = randomToken();
    const hash = await sha256(token);
    if (this.#match) return { ok: false, status: 409, error: "That match code is taken" };
    const steps: TraceStep[] = [];
    try {
      const match = newMatch(map, req, code, hash, Date.now(), player, origin);
      steps.push({ service: "Durable Object", label: `Created match ${code}`, detail: `${match.mode} match, ${match.seats.length} seats` });
      await this.#save(match, steps, { [INITIAL_KEY]: match.state });
      log({ event: "match_created", code, mode: match.mode, factions: match.state.factions, deadline: match.deadline?.minutes ?? null });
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
    const fresh = await freshTokens();
    const m = this.#match;
    if (!m) return { ok: false, status: 404, error: "No match with that code" };
    const trace = new Tracer(null);
    try {
      const match = claimSeat(m, faction, commander, hash, Date.now(), player);
      trace.step("Durable Object", `Seated ${FACTIONS[faction].short}`, "stored a hash of the new seat token");
      // Chapter 3: taking the last seat starts round 1, with its deadline and turn reports.
      if (statusOf(match) === "playing") await this.#newRound(match, trace, fresh, null);
      else {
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

  // --- Alarms (Chapter 3) -------------------------------------------------------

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
    const due = resolveAtDeadline(this.#map(m.state.mapId), m, Date.now());
    if (!due) {
      // An alarm for an older deadline: make sure the current one is set, then sleep again.
      if (m.deadline?.at && statusOf(m) === "playing") await this.ctx.storage.setAlarm(m.deadline.at);
      return;
    }
    const trace = new Tracer(null);
    const late = due.missing.map((f) => FACTIONS[f].short).join(", ");
    trace.step("Alarm", `Round ${m.state.round}'s deadline passed`, due.missing.length ? `no orders from ${late}, so their fleets held` : "every order was already in");
    trace.step("Engine", `Resolved round ${m.state.round}`, `${due.match.last!.report.events.length} events`);
    log({ event: "round_deadline", code: m.code, round: m.state.round, missing: due.missing });
    await this.#newRound(due.match, trace, fresh, "deadline");
  }
  // #endregion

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
    this.#broadcast({ reason: "presence" }, new Tracer(null).finish(), server);
    // If recording or archiving a finished match failed earlier, try again now that the object is awake.
    if (this.#needsRecording()) this.ctx.waitUntil(this.#record(new Tracer(null)));
    if (this.#needsArchiving()) this.ctx.waitUntil(this.#archive(new Tracer(null)));
    return new Response(null, { status: 101, webSocket: client });
  }
  // #endregion

  // #region snippet:do-message
  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const trace = new Tracer(null);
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
    const { you } = ws.deserializeAttachment() as Attachment;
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
  async #newRound(match: MatchRecord, trace: Tracer, fresh: FreshTokens, cause: ResolveCause | null): Promise<void> {
    const seats = reportSeats(match);
    const round = match.state.round;
    const next: MatchRecord = {
      ...match,
      // This round's reply addresses, plus last round's, so a late reply gets an answer instead of a bounce.
      mail: [...(match.mail ?? []).filter((t) => t.round >= round - 1), ...seats.map((s) => ({ hash: fresh[s.faction].hash, faction: s.faction, round }))],
    };
    const report = cause ? match.last?.report : undefined;
    await this.#save(next, trace, report ? { [roundKey(report.round)]: report } : undefined);
    if (next.state.status === "finished") {
      if (this.#needsRecording()) await this.#record(trace);
      if (this.#needsArchiving()) await this.#archive(trace);
    }
    await this.#queueReports(seats, fresh, trace);
    this.#broadcast(cause ? { cause } : { reason: "joined" }, trace.finish());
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
    const before = this.#match?.deadline?.at ?? null;
    const at = match.deadline?.at ?? null;
    const writes: Promise<unknown>[] = [this.ctx.storage.put({ ...extra, [STORAGE_KEY]: match })];
    if (at !== before) writes.push(at ? this.ctx.storage.setAlarm(at) : this.ctx.storage.deleteAlarm());
    await Promise.all(writes);
    this.#match = match;
    const steps: TraceStep[] = [{ service: "Storage", label: "Saved the match", ms: performance.now() - started, detail: "Durable Object storage (SQLite)" }];
    if (at !== before && at) steps.push({ service: "Alarm", label: `Set for ${utc(at)}`, detail: "the object wakes itself then, even if nobody is connected" });
    if (at !== before && !at && before) steps.push({ service: "Alarm", label: "Cancelled", detail: "the match is over" });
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
