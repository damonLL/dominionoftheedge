// Chapter 4: an AI commander, built with the Agents SDK.
//
// Each AI seat has its own Agent, named after the match and the faction. An Agent is
// a Durable Object with more built in: this.schedule() runs one of its methods later
// and retries it if it throws, and this.sql is the object's own SQLite database, where
// the commander keeps a journal of every round it plays.
//
// Each round the match briefs the commander with what every player can see. The
// commander schedules its planning, so the match never waits for a model, then asks
// Workers AI for orders through AI Gateway, checks them, writes them in its journal
// and hands them back to the match, which treats them like anyone else's.

import { Agent } from "agents";
import { FACTIONS, type Order } from "../engine";
import type { TraceStep } from "../shared/api";
import { buildPrompt, fallbackOrders, optionsFor, parseReply, replySchema, type Briefing, type JournalEntry } from "./commander-logic";
import { SQL } from "./sql";
import { countGuard, reserveTurn, type Budget } from "./defence";

/** What a commander decided for one round, and how. */
interface Plan {
  orders: Order[];
  notes: string;
  message: string;
  /** "ai": the model's orders. "rules": the rules commander's, for `reason`. */
  source: "ai" | "rules";
  reason: string;
}

/** Neurons per million input and output tokens, from each model's published price. */
const NEURONS_PER_M: Record<string, [number, number]> = {
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": [26_668, 204_805],
  "@cf/meta/llama-4-scout-17b-16e-instruct": [24_545, 77_273],
  "@cf/openai/gpt-oss-20b": [18_182, 27_273],
};

const AI_TIMEOUT_MS = 45_000;

/** The Workers AI binding's run(), for a model name that comes from configuration. */
type RunModel = (model: string, input: object, options?: AiOptions) => Promise<unknown>;

export class Commander extends Agent<Env> {
  // #region snippet:agent-brief
  /** Called by the match at the start of each round. Returns at once: the planning runs on a schedule. */
  async brief(b: Briefing, budget?: Budget): Promise<TraceStep[]> {
    this.#ensureJournal();
    // Delay 0 means "as soon as possible", in a new invocation of this Agent with its own
    // time limit. If plan() throws, the scheduler runs it again, up to three times.
    await this.schedule(0, "plan", { ...b, budget }, { retry: { maxAttempts: 3, baseDelayMs: 1_000 } });
    return [{ service: "Agents SDK", label: `Briefed the ${FACTIONS[b.faction].short} AI commander`, detail: "it plans in its own Agent, on a schedule" }];
  }
  // #endregion

  // #region snippet:agent-plan
  /** Runs from the schedule. Safe to run twice: a round already in the journal is sent again as it was. */
  async plan({ budget, ...b }: Briefing & { budget?: Budget }): Promise<void> {
    this.#ensureJournal();
    const who = FACTIONS[b.faction].short;
    const steps: TraceStep[] = [{ service: "Agents SDK", label: `The ${who} AI commander planned round ${b.round}`, detail: "this.schedule() ran plan() in the commander's Agent" }];
    let plan = this.#journalFor(b.round);
    if (plan) {
      steps.push({ service: "Agents SDK", label: "Found this round in the journal", detail: "a retry sends the same orders and doesn't ask the model again" });
    } else {
      plan = await this.#think(b, steps, budget);
      this.sql`INSERT OR REPLACE INTO journal (round, orders, notes, message, source, reason, at)
        VALUES (${b.round}, ${JSON.stringify(plan.orders)}, ${plan.notes}, ${plan.message}, ${plan.source}, ${plan.reason}, ${Date.now()})`;
      steps.push({ service: "Agents SDK", label: `Wrote round ${b.round} in the journal`, detail: "this.sql, the Agent's own SQLite database" });
    }
    // Hand the orders to the match. If this throws, the scheduler retries plan(), which finds the journal entry.
    const res = await this.env.MATCH.getByName(b.code).aiOrders({ faction: b.faction, round: b.round, orders: plan.orders, message: plan.message, steps, planner: plan.source });
    if (!res.ok) log({ event: "ai_orders_refused", code: b.code, faction: b.faction, round: b.round, reason: res.reason });
  }
  // #endregion

  // #region snippet:agent-think
  /** Asks the model for orders, or uses the rules commander when it can't or shouldn't. Never throws. */
  async #think(b: Briefing, steps: TraceStep[], budget?: Budget): Promise<Plan> {
    const fallback = fallbackOrders(b.map, b.state, b.faction);
    const rules = (reason: string): Plan => {
      steps.push({ service: "Engine", label: "The rules commander chose the orders", detail: reason });
      return { orders: fallback, notes: "", message: "", source: "rules", reason };
    };
    const model = this.env.AI_MODEL.trim();
    if (!model) return rules("AI_MODEL is empty, so Workers AI is off");

    // Take a turn from today's allowance in D1 first, so the game can't spend more than it.
    const day = new Date().toISOString().slice(0, 10);
    try {
      if (!(await reserveTurn(this.env, budget, b.code, day))) {
        countGuard(this.env, "ai_budget");
        steps.push({ service: "D1", label: "No model turn available", detail: "Daily allowances reset at 00:00 UTC" });
        return rules("a daily allowance was reached");
      }
    } catch {
      countGuard(this.env, "ai_unavailable");
      steps.push({ service: "D1", label: "Couldn't reserve a model turn" });
      return rules("the allowance check was unavailable");
    }
    steps.push({ service: "D1", label: "Reserved one model turn", detail: "Checked the daily allowances before asking Workers AI" });

    const fleets = optionsFor(b.map, b.state, b.faction);
    const journal = this.sql<JournalEntry>`SELECT round, notes, message FROM journal WHERE round < ${b.round} ORDER BY round DESC LIMIT 2`.reverse();
    const prompt = buildPrompt(b, journal, fleets);
    const gateway = this.env.AI_GATEWAY.trim();
    const started = Date.now();
    try {
      const run = this.env.AI.run.bind(this.env.AI) as unknown as RunModel;
      const answer = (await run(
        model,
        {
          messages: [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ],
          response_format: { type: "json_schema", json_schema: replySchema(fleets) },
          max_tokens: 600,
          temperature: 0.7,
        },
        {
          // AI Gateway counts every request, its tokens and its cost, and can rate limit them.
          // collectLog: false keeps the request out of its logs: prompts contain what players wrote.
          ...(gateway ? { gateway: { id: gateway, collectLog: false } } : {}),
          signal: AbortSignal.timeout(AI_TIMEOUT_MS),
        },
      )) as { response?: unknown; usage?: { prompt_tokens?: number; completion_tokens?: number } };
      const tokensIn = answer.usage?.prompt_tokens ?? 0;
      const tokensOut = answer.usage?.completion_tokens ?? 0;
      const rate = NEURONS_PER_M[model];
      const neurons = rate ? (tokensIn * rate[0] + tokensOut * rate[1]) / 1_000_000 : 0;
      steps.push({
        service: "Workers AI",
        label: `Asked ${model.split("/").at(-1)} for orders`,
        ms: Date.now() - started,
        detail: `${tokensIn.toLocaleString("en")} tokens in, ${tokensOut.toLocaleString("en")} out${neurons ? `, about ${Math.round(neurons)} neurons` : ""}`,
      });
      if (gateway) steps.push({ service: "AI Gateway", label: `Through the "${gateway}" gateway`, detail: "counted in its analytics, and kept out of its logs" });
      await this.env.DB.prepare(SQL.addAiUsage).bind(day, tokensIn, tokensOut, neurons).run();

      const reply = parseReply(answer.response, fleets, fallback);
      steps.push({
        service: "Engine",
        label: `Checked ${reply.orders.length} ${reply.orders.length === 1 ? "order" : "orders"}`,
        detail: reply.replaced.length ? `not a legal choice for ${reply.replaced.join(", ")}, so the rules commander chose those` : "every one was a legal choice",
      });
      log({ event: "ai_turn", code: b.code, faction: b.faction, round: b.round, model, tokensIn, tokensOut, neurons: Math.round(neurons), ms: Date.now() - started, replaced: reply.replaced.length });
      return { ...reply, source: "ai", reason: reply.replaced.length ? `replaced ${reply.replaced.length}` : "" };
    } catch {
      countGuard(this.env, "ai_unavailable");
      steps.push({ service: "Workers AI", label: "The model turn failed", ms: Date.now() - started });
      log({ event: "ai_turn_failed", faction: b.faction, round: b.round });
      return rules("the model call failed");
    }
  }
  // #endregion

  #ensureJournal(): void {
    this.sql`CREATE TABLE IF NOT EXISTS journal (
      round INTEGER PRIMARY KEY, orders TEXT NOT NULL, notes TEXT NOT NULL, message TEXT NOT NULL,
      source TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL)`;
  }

  #journalFor(round: number): Plan | null {
    const [row] = this.sql<{ orders: string; notes: string; message: string; source: string; reason: string }>`
      SELECT orders, notes, message, source, reason FROM journal WHERE round = ${round}`;
    if (!row) return null;
    return { orders: JSON.parse(row.orders) as Order[], notes: row.notes, message: row.message, source: row.source === "ai" ? "ai" : "rules", reason: row.reason };
  }
}

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify(fields));
}
