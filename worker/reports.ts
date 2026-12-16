// Chapter 3: the emails the game sends, as plain text and HTML.
//
// Pure functions that turn a match into a turn report, a receipt for emailed
// orders, or a confirmation email. The match's Durable Object renders reports,
// because it has the board. The queue consumer (worker/mail.ts) only adds the
// footer and sends them.

import {
  FACTIONS,
  activeFactions,
  moveTargets,
  supplyCounts,
  type FactionId,
  type GameEvent,
  type RoundReport,
  type StarMap,
} from "../engine";
import type { MatchRecord } from "./match-logic";
import { REPLY_MARKER, nameOf } from "./orders-text";

export interface EmailContent {
  subject: string;
  text: string;
  html: string;
}

/** The pieces an email is built from, so text and HTML always say the same thing. */
export type Block = { h: string } | { p: string } | { list: string[] } | { code: string[] } | { link: string; label: string } | { marker: string };

export function render(subject: string, blocks: Block[]): EmailContent {
  const text: string[] = [];
  const html: string[] = [];
  for (const b of blocks) {
    if ("marker" in b) {
      text.push(`## ${b.marker} ##`);
      html.push(`<p style="color:#8a8f98;font-size:12px">## ${esc(b.marker)} ##</p>`);
    } else if ("h" in b) {
      text.push(b.h.toUpperCase());
      html.push(`<h2 style="font-size:16px;margin:20px 0 6px">${esc(b.h)}</h2>`);
    } else if ("p" in b) {
      text.push(b.p);
      html.push(`<p style="margin:0 0 10px">${esc(b.p)}</p>`);
    } else if ("list" in b) {
      text.push(b.list.map((l) => `- ${l}`).join("\n"));
      html.push(`<ul style="margin:0 0 10px;padding-left:20px">${b.list.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`);
    } else if ("code" in b) {
      text.push(b.code.map((l) => `    ${l}`).join("\n"));
      html.push(`<pre style="background:#f3f4f6;padding:8px 10px;margin:0 0 10px;font-size:13px">${b.code.map(esc).join("\n")}</pre>`);
    } else {
      text.push(`${b.label}: ${b.link}`);
      html.push(`<p style="margin:0 0 10px"><a href="${esc(b.link)}">${esc(b.label)}</a></p>`);
    }
  }
  return {
    subject,
    text: `${text.join("\n\n")}\n`,
    html: `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111;max-width:600px">${html.join("\n")}</div>`,
  };
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Deadlines are written in UTC, with the day, so they mean the same thing to everyone. */
export function utc(at: number): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).format(at);
  return `${parts} UTC`;
}

/** What happened in a round, in words, most dramatic first. */
export function eventLines(map: StarMap, report: RoundReport): string[] {
  const short = (f: FactionId) => FACTIONS[f].short;
  const nice = (reason: string) => reason.replace(/\b(solar|cobalt|viridian|ultraviolet)\b/g, (f) => short(f as FactionId));
  const line = (e: GameEvent): string => {
    switch (e.type) {
      case "victory":
        return e.winners.length === 1 ? `${FACTIONS[e.winners[0]!].name} wins: ${e.reason}.` : `Draw between ${e.winners.map(short).join(", ")}: ${e.reason}.`;
      case "eliminated":
        return `The ${FACTIONS[e.faction].name} has been eliminated.`;
      case "destroyed":
        return `${short(e.faction)} fleet at ${nameOf(map, e.at)} destroyed by ${short(e.by)}.`;
      case "bounce":
        return `${short(e.faction)} move from ${nameOf(map, e.from)} to ${nameOf(map, e.to)} failed: ${nice(e.reason)}.`;
      case "move":
        return `${short(e.faction)} fleet moved from ${nameOf(map, e.from)} to ${nameOf(map, e.to)}.`;
      case "capture":
        return `${short(e.faction)} took ${nameOf(map, e.system)}${e.previous ? ` from ${short(e.previous)}` : ""}.`;
      case "build":
        return `${short(e.faction)} commissioned a fleet at ${nameOf(map, e.at)}.`;
      case "disband":
        return `${short(e.faction)} ran short of supply and disbanded the fleet at ${nameOf(map, e.at)}.`;
    }
  };
  const order: GameEvent["type"][] = ["victory", "eliminated", "destroyed", "bounce", "move", "capture", "build", "disband"];
  const lines = [...report.events].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type)).map(line);
  for (const o of report.orders) {
    if (o.outcome === "invalid") lines.push(`${short(o.faction)} order at ${nameOf(map, o.from)} was illegal (${o.note}), so the fleet held.`);
  }
  return lines.length ? lines : ["Every fleet held position."];
}

// #region snippet:mail-report
/** One commander's turn report: what happened, where their fleets can go, and how to reply. */
export function turnReport(m: MatchRecord, map: StarMap, faction: FactionId, replyTo: string | null): EmailContent {
  const s = m.state;
  const counts = supplyCounts(s);
  const standings = activeFactions(s)
    .sort((a, b) => counts[b] - counts[a])
    .map((f) => `${FACTIONS[f].name}: ${counts[f]}${f === faction ? " (you)" : ""}`);
  const lastRound: Block[] = m.last ? [{ h: `What happened in round ${m.last.report.round}` }, { list: eventLines(map, m.last.report) }] : [];
  const matchLink: Block[] = m.origin ? [{ link: `${m.origin}/match/${m.code}`, label: "The match in your browser (on the device you joined from)" }] : [];

  if (s.status === "finished") {
    const winners = s.winners ?? [];
    const result = winners.length === 1 ? `${FACTIONS[winners[0]!].short} wins` : winners.length ? "a draw" : "no survivors";
    return render(`Match ${m.code} is over: ${result}`, [
      { h: `Match ${m.code} is over` },
      { p: winners.includes(faction) ? (winners.length === 1 ? "You won." : "You share the draw.") : "The match is over." },
      ...lastRound,
      { h: "Final worlds held" },
      { list: s.factions.map((f) => `${FACTIONS[f].name}: ${counts[f]}${f === faction ? " (you)" : ""}`) },
      ...(m.origin ? [{ link: `${m.origin}/api/matches/${m.code}/replay`, label: "Download the replay" }] : []),
    ]);
  }

  const due = m.deadline?.at ? utc(m.deadline.at) : "the deadline";
  const fleets = s.fleets.filter((f) => f.faction === faction);
  const [first, second] = fleets;
  const examples = [
    first ? `${nameOf(map, first.at)} holds` : "Corona holds",
    second ? `${nameOf(map, second.at)} to ${nameOf(map, moveTargets(map, second)[0] ?? second.at)}` : "Corona to Kestrel",
  ];
  return render(`Round ${s.round} of ${s.maxRounds} in match ${m.code}: orders due ${due}`, [
    ...(replyTo ? [{ marker: REPLY_MARKER }] : []),
    { h: `Match ${m.code}, round ${s.round} of ${s.maxRounds}` },
    { p: `You command the ${FACTIONS[faction].name}. Orders are due by ${due}. When the deadline passes, the round resolves, and fleets without orders hold.` },
    ...lastRound,
    { h: "Your fleets" },
    fleets.length
      ? { list: fleets.map((f) => `${nameOf(map, f.at)}: can move to ${moveTargets(map, f).map((t) => nameOf(map, t)).join(", ")}`) }
      : { p: "You have no fleets this round." },
    { h: `Worlds held (${s.victoryThreshold} wins)` },
    { list: standings },
    ...(replyTo
      ? [
          { h: "How to give orders" },
          { p: `Reply to this email. Replies go to ${replyTo}, which takes orders for this round only, and only from the address this report was sent to.` },
          { p: "Write one order per line, above the quoted report. For example:" },
          { code: [...examples, "Ember Reach supports Corona to Kestrel"] },
          { p: 'Fleets you don\'t mention hold, and "hold all" holds every fleet. Until the deadline, a new reply replaces your earlier orders.' },
        ]
      : []),
    ...matchLink,
  ]);
}
// #endregion

/** The answer to an emailed reply. */
export function receipt(input: {
  code: string;
  round: number;
  subject: string;
  understood?: string[];
  problems?: string[];
  note?: string;
  resolved?: boolean;
  deadline?: number | null;
}): EmailContent {
  const subject = input.subject.toLowerCase().startsWith("re:") ? input.subject : `Re: ${input.subject || `Match ${input.code}`}`;
  if (input.note) return render(subject, [{ p: input.note }]);
  if (input.problems?.length) {
    return render(subject, [
      { p: `Your orders for round ${input.round} of match ${input.code} weren't sealed, because some lines couldn't be used:` },
      { list: input.problems },
      { p: "Nothing from that email was used, and any orders you sealed before still stand. Fix those lines and reply again." },
    ]);
  }
  return render(subject, [
    { p: `Sealed your orders for round ${input.round} of match ${input.code}:` },
    input.understood?.length ? { list: input.understood } : { p: "Every fleet holds." },
    { p: "Fleets you didn't mention hold." },
    {
      p: input.resolved
        ? "Those were the last orders the round was waiting for, so it has resolved. Your next turn report is on its way."
        : `Until ${input.deadline ? utc(input.deadline) : "the deadline"}, a new reply replaces these orders.`,
    },
  ]);
}

/** Sent to a new address. Nothing else goes to it until this link is used. */
export function confirmation(origin: string, token: string): EmailContent {
  return render("Confirm your email address for Dominion of the Edge", [
    { p: "Someone signed in to Dominion of the Edge asked to send turn reports for their matches to this address." },
    { link: `${origin}/email/confirm?token=${token}`, label: "Confirm this address" },
    { p: "The link works for 24 hours. If you didn't ask for this, ignore this email: nothing else will be sent to you." },
  ]);
}

/** Added to every email except the confirmation: how to stop them, and the privacy note. */
export function withFooter(content: EmailContent, origin: string, unsubscribeToken: string): EmailContent {
  const stop = `${origin}/email/stop?token=${unsubscribeToken}`;
  const privacy = `${origin}/privacy`;
  return {
    subject: content.subject,
    text: `${content.text}\n--\nYou get these because you added this address in Dominion of the Edge.\nStop them and remove your address: ${stop}\nPrivacy note: ${privacy}\n`,
    html: `${content.html}<hr style="border:0;border-top:1px solid #ddd;margin:20px 0 10px"><p style="font-size:12px;color:#6b7280">You get these because you added this address in Dominion of the Edge. <a href="${esc(stop)}">Stop them and remove your address</a> · <a href="${esc(privacy)}">Privacy note</a></p>`,
  };
}
