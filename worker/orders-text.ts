// Chapter 3: orders written in an email reply, one per line.
//
//   Corona to Kestrel
//   Helios Prime holds
//   Ember Reach supports Corona to Kestrel
//
// Systems can be written by name or by id, in any case. Lines that mention no
// system are ignored, so greetings and sign-offs are fine. A line that mentions
// a system but can't be read is reported back, and then nothing is sealed: a
// commander should never find out after the deadline that half their orders
// were dropped. Pure functions, so tests can run them without Cloudflare.

import { checkOrder, getSystem, type FactionId, type GameState, type Order, type StarMap, type SystemId } from "../engine";

/** The first line of every turn report. Everything from here down is the quoted report, not orders. */
export const REPLY_MARKER = "Write your orders above this line";

export interface ParsedOrders {
  orders: Order[];
  /** How each order was understood, in words, for the receipt. */
  understood: string[];
  /** Lines that couldn't be read or aren't legal. If there are any, nothing should be sealed. */
  problems: string[];
}

const HOLD = new Set(["hold", "holds", "holding", "stay", "stays", "stand", "stands"]);
const MOVE = new Set(["move", "moves", "moving", "go", "goes", "jump", "jumps", "attack", "attacks", "advance", "advances"]);
const TO = new Set(["to", "into", "towards", "onto"]);
const SUPPORT = new Set(["support", "supports", "supporting", "back", "backs"]);
const FILLER = new Set(["the", "fleet", "fleets", "at", "from", "in", "my", "our", "please", "and", "then", "a", "an", "i", "will", "should", "shall", "order", "orders", "s"]);

/** Where the reply ends and the quoted report or a signature begins. */
function isEndOfReply(line: string): boolean {
  const t = line.trim();
  return (
    t.toLowerCase().includes(REPLY_MARKER.toLowerCase()) ||
    /^on .+wrote:$/i.test(t) ||
    /^-{2,}\s*(original message|forwarded message)/i.test(t) ||
    /^(from|sent|date):\s/i.test(t) ||
    /^_{5,}$/.test(t) ||
    line.trimEnd() === "--"
  );
}

/** Every way to write each system, longest first so "helios prime" wins over "helios". */
function aliases(map: StarMap): [string, SystemId][] {
  const out = new Map<string, SystemId>();
  for (const s of map.systems) {
    const name = s.name.toLowerCase();
    out.set(name, s.id).set(s.id.toLowerCase(), s.id);
    if (name.startsWith("the ")) out.set(name.slice(4), s.id);
  }
  return [...out].sort((a, b) => b[0].length - a[0].length);
}

type Token = { sys: SystemId } | { word: "hold" | "move" | "to" | "support" | "all" } | { other: string };

function tokenize(line: string, names: [string, SystemId][]): Token[] {
  let text = ` ${line.toLowerCase()} `
    .replace(/->|=>|→|—|–/g, " to ")
    .replace(/\s-+\s/g, " to ")
    .replace(/[^a-z0-9'\s]/g, " ")
    .replace(/'/g, " ");
  // Swap each system name for a placeholder before splitting, since names can have spaces.
  // The # keeps a shorter alias (the id "corona") from matching inside a placeholder ("#corona").
  for (const [alias, id] of names) {
    text = text.replace(new RegExp(`(?<![a-z0-9#])${alias.replace(/\s+/g, "\\s+")}(?![a-z0-9])`, "g"), ` #${id} `);
  }
  const tokens: Token[] = [];
  for (const raw of text.split(/\s+/).filter(Boolean)) {
    if (raw.startsWith("#")) tokens.push({ sys: raw.slice(1) });
    else if (HOLD.has(raw)) tokens.push({ word: "hold" });
    else if (MOVE.has(raw)) tokens.push({ word: "move" });
    else if (TO.has(raw)) tokens.push({ word: "to" });
    else if (SUPPORT.has(raw)) tokens.push({ word: "support" });
    else if (raw === "all" || raw === "everything" || raw === "everyone") tokens.push({ word: "all" });
    else if (!FILLER.has(raw)) tokens.push({ other: raw });
  }
  return tokens;
}

/** Reads the token pattern: S = system, H = hold, M = move, T = to, P = support. */
function shape(tokens: Token[]): string {
  return tokens.map((t) => ("sys" in t ? "S" : "word" in t ? { hold: "H", move: "M", to: "T", support: "P", all: "A" }[t.word] : "?")).join("");
}

// #region snippet:mail-parse
export function parseOrders(map: StarMap, state: GameState, faction: FactionId, body: string): ParsedOrders {
  const names = aliases(map);
  const byFleet = new Map<string, Order>();
  const problems: string[] = [];
  let holdAll = false;

  for (const rawLine of body.split(/\r?\n/)) {
    if (isEndOfReply(rawLine)) break;
    if (rawLine.trimStart().startsWith(">")) continue;
    const line = rawLine.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
    if (!line) continue;

    const tokens = tokenize(line, names);
    const s = shape(tokens);
    if (s === "AH" || s === "HA") {
      holdAll = true;
      continue;
    }
    const systems = tokens.flatMap((t) => ("sys" in t ? [t.sys] : []));
    if (systems.length === 0) continue; // chatter, not an order

    let order: Order | null = null;
    const [a, b, c] = systems as [SystemId, SystemId?, SystemId?];
    const fleet = state.fleets.find((f) => f.at === a);
    const id = fleet?.id ?? "";
    if (s === "SH" || s === "HS") order = { type: "hold", fleet: id };
    else if (["STS", "SMS", "SMTS", "MSTS"].includes(s)) order = { type: "move", fleet: id, to: b! };
    else if (s === "SPS" || s === "SPSH") order = { type: "support", fleet: id, target: b! };
    else if (["SPSTS", "SPSMS", "SPSMTS"].includes(s)) order = { type: "support", fleet: id, target: b!, to: c! };

    if (!order) {
      problems.push(`"${line}": couldn't read this. Write orders like "Corona to Kestrel".`);
      continue;
    }
    if (!fleet || fleet.faction !== faction) {
      problems.push(`"${line}": you have no fleet at ${nameOf(map, a)}.`);
      continue;
    }
    // The browser only offers legal orders. By email anything can be written, so check here.
    const illegal = checkOrder(map, state, fleet, order);
    if (illegal) problems.push(`"${line}": ${illegal}.`);
    else if (byFleet.has(fleet.id)) problems.push(`"${line}": that's a second order for the fleet at ${nameOf(map, a)}.`);
    else byFleet.set(fleet.id, order);
  }

  const orders = [...byFleet.values()];
  if (orders.length === 0 && !holdAll && problems.length === 0) {
    problems.push('No orders found. Write one order per line above the quoted report, or "hold all".');
  }
  return { orders, understood: orders.map((o) => orderText(map, state, o)), problems };
}
// #endregion

/** An order in words, with no symbols, for emails. */
export function orderText(map: StarMap, state: GameState, order: Order): string {
  const from = nameOf(map, state.fleets.find((f) => f.id === order.fleet)?.at ?? order.fleet);
  switch (order.type) {
    case "hold":
      return `${from} holds`;
    case "move":
      return `${from} moves to ${nameOf(map, order.to)}`;
    case "support":
      return order.to === undefined
        ? `${from} supports ${nameOf(map, order.target)} holding`
        : `${from} supports ${nameOf(map, order.target)} moving to ${nameOf(map, order.to)}`;
  }
}

export function nameOf(map: StarMap, id: SystemId): string {
  return getSystem(map, id)?.name ?? id;
}
