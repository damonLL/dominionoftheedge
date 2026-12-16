// Chapter 3: deadlines, emailed orders and the emails themselves. All pure
// functions, so none of this needs Cloudflare to run.

import { describe, expect, it } from "vitest";
import { THE_RIM, type FactionId } from "../../engine";
import { mailToken } from "../crypto";
import { bodyText, isAutomatic, parseReplyAddress, replyAddress } from "../inbox";
import { claimSeat, lockOrders, newMatch, reportSeats, resolveAtDeadline, startRoundClock, statusOf, type MatchRecord } from "../match-logic";
import { REPLY_MARKER, orderText, parseOrders } from "../orders-text";
import { confirmation, receipt, render, turnReport, withFooter } from "../reports";

const NOW = 1_700_000_000_000;
const MIN = 60_000;
const both: FactionId[] = ["solar", "ultraviolet"];
const vale = { id: "p-vale", callsign: "Vale" };
const kite = { id: "p-kite", callsign: "Kite" };

/** An online match with a deadline, both seats taken by signed-in players. */
function started(minutes = 60): MatchRecord {
  const m = newMatch(
    THE_RIM,
    { mode: "online", factions: both, commanders: {}, creatorFaction: "solar", deadlineMinutes: minutes },
    "XYZ789",
    "solar-hash",
    NOW,
    vale,
    "https://example.test",
  );
  return claimSeat(m, "ultraviolet", "", "uv-hash", NOW + MIN, kite);
}

const solarOrders = (body: string, m = started()) => parseOrders(THE_RIM, m.state, "solar", body);

describe("round deadlines", () => {
  it("only gives online matches a deadline, and starts no clock in the lobby", () => {
    const req = { factions: both, commanders: {}, deadlineMinutes: 5 };
    expect(newMatch(THE_RIM, { ...req, mode: "local" }, "ABC234", "h", NOW).deadline).toBeNull();
    const lobby = newMatch(THE_RIM, { ...req, mode: "online", creatorFaction: "solar" }, "ABC234", "h", NOW);
    expect(lobby.deadline).toEqual({ minutes: 5, at: null });
    expect(startRoundClock(lobby, NOW).deadline!.at).toBeNull();
  });

  it("starts the first round's clock when the last seat is taken", () => {
    const m = started(60);
    expect(statusOf(m)).toBe("playing");
    expect(m.deadline!.at).toBe(NOW + MIN + 60 * MIN);
  });

  it("does nothing before the deadline, or in a match without one", () => {
    const m = started(60);
    expect(resolveAtDeadline(THE_RIM, m, m.deadline!.at! - 1)).toBeNull();
    expect(resolveAtDeadline(THE_RIM, { ...m, deadline: null }, NOW + 999 * MIN)).toBeNull();
  });

  it("resolves at the deadline with the orders that are in, and holds the rest", () => {
    const m0 = started(60);
    const { match: m1 } = lockOrders(THE_RIM, m0, ["solar"], { solar: [{ type: "move", fleet: "solar-2", to: "kestrel" }] }, NOW + 2 * MIN);
    const at = m1.deadline!.at!;
    const due = resolveAtDeadline(THE_RIM, m1, at)!;
    expect(due.missing).toEqual(["ultraviolet"]);
    expect(due.match.state.round).toBe(2);
    expect(due.match.orders).toEqual({});
    expect(due.match.state.fleets.find((f) => f.id === "solar-2")!.at).toBe("kestrel");
    expect(due.match.state.fleets.find((f) => f.id === "ultraviolet-4")!.at).toBe("umbra");
    // The next round gets a fresh deadline, so a repeat of the same alarm finds nothing to do.
    expect(due.match.deadline!.at).toBe(at + 60 * MIN);
    expect(resolveAtDeadline(THE_RIM, due.match, at)).toBeNull();
  });

  it("restarts the clock when the last orders arrive before the deadline", () => {
    const m0 = started(60);
    const now = NOW + 10 * MIN;
    const { match, resolved } = lockOrders(THE_RIM, m0, ["solar", "ultraviolet"], { solar: [], ultraviolet: [] }, now);
    expect(resolved).toBe(true);
    expect(match.deadline!.at).toBe(now + 60 * MIN);
  });

  it("stops the clock when the match is over", () => {
    const m = started();
    const over: MatchRecord = { ...m, state: { ...m.state, status: "finished", winners: ["solar"] } };
    expect(startRoundClock(over, NOW).deadline!.at).toBeNull();
    expect(resolveAtDeadline(THE_RIM, over, NOW + 999 * MIN)).toBeNull();
  });
});

describe("who gets turn reports", () => {
  it("sends them to signed-in seats in online matches with a deadline", () => {
    expect(reportSeats(started())).toEqual([
      { faction: "solar", playerId: "p-vale" },
      { faction: "ultraviolet", playerId: "p-kite" },
    ]);
  });

  it("skips guests, matches without a deadline, local matches and the lobby", () => {
    const m = started();
    expect(reportSeats({ ...m, seats: m.seats.map((s) => (s.faction === "ultraviolet" ? { ...s, playerId: null } : s)) })).toEqual([
      { faction: "solar", playerId: "p-vale" },
    ]);
    expect(reportSeats({ ...m, deadline: null })).toEqual([]);
    expect(reportSeats({ ...m, mode: "local" })).toEqual([]);
    expect(reportSeats({ ...m, seats: m.seats.map((s) => ({ ...s, claimed: s.faction === "solar" })) })).toEqual([]);
  });

  it("sends the final report to everyone, eliminated or not", () => {
    const m = started();
    const fleets = m.state.fleets.filter((f) => f.faction === "solar");
    const over: MatchRecord = { ...m, state: { ...m.state, fleets, status: "finished", winners: ["solar"] } };
    expect(reportSeats(over).map((s) => s.faction)).toEqual(["solar", "ultraviolet"]);
  });
});

describe("reading orders from an email", () => {
  it("reads moves, holds and supports by name or id, in any case", () => {
    const p = solarOrders("CORONA to kestrel\nhelios holds\nEmber Reach supports Corona to Cinder Gate");
    expect(p.problems).toEqual([]);
    expect(p.orders).toEqual([
      { type: "move", fleet: "solar-2", to: "kestrel" },
      { type: "hold", fleet: "solar-1" },
      { type: "support", fleet: "solar-3", target: "corona", to: "cinder" },
    ]);
    expect(p.understood).toEqual(["Corona moves to Kestrel", "Helios Prime holds", "Ember Reach supports Corona moving to Cinder Gate"]);
  });

  it("accepts arrows, dashes, bullets, numbering and chatter", () => {
    const p = solarOrders("Hi,\n\n1. Corona -> Kestrel\n- Helios Prime - Cinder Gate\n* My fleet at Ember Reach holds\n\nThanks!");
    expect(p.problems).toEqual([]);
    expect(p.orders.map((o) => o.type)).toEqual(["move", "move", "hold"]);
  });

  it("stops at the quoted report, so its fleet list isn't read as orders", () => {
    const m = started();
    const report = turnReport(m, THE_RIM, "solar", "orders+xyz789-token@example.test").text;
    const quoted = report.split("\n").map((l) => `> ${l}`).join("\n");
    expect(solarOrders(`Corona to Kestrel\n\nOn Mon, 1 Jan, Dominion of the Edge wrote:\n${quoted}`, m).orders).toHaveLength(1);
    // Some mail apps paste the report without quote marks. The marker line still ends the reply.
    expect(solarOrders(`Corona to Kestrel\n\n${report}`, m)).toMatchObject({ problems: [], orders: [{ to: "kestrel" }] });
  });

  it('takes "hold all" as orders for every fleet', () => {
    expect(solarOrders("Hold all, please")).toEqual({ orders: [], understood: [], problems: [] });
  });

  it("reports lines it can't use, so the caller seals nothing", () => {
    const p = solarOrders("Corona to Kestrel\nUmbra Prime holds\nHelios Prime to Kestrel\nCorona holds\nKestrel Corona Helios");
    expect(p.problems).toHaveLength(4);
    expect(p.problems[0]).toMatch(/no fleet at Umbra Prime/);
    expect(p.problems[1]).toMatch(/no hyperlane from Helios Prime to Kestrel/);
    expect(p.problems[2]).toMatch(/second order/);
    expect(p.problems[3]).toMatch(/couldn't read/);
  });

  it("says so when an email has no orders at all", () => {
    expect(solarOrders("Thanks!").problems).toEqual([expect.stringMatching(/No orders found/)]);
  });

  it("writes a support for a holding fleet in words", () => {
    const m = started();
    expect(orderText(THE_RIM, m.state, { type: "support", fleet: "solar-1", target: "corona" })).toBe("Helios Prime supports Corona holding");
  });
});

describe("reply addresses", () => {
  it("round-trips a match code and token", () => {
    const token = mailToken();
    expect(token).toMatch(/^[a-z2-7]{32}$/);
    const to = replyAddress("example.test", "XYZ789", token);
    expect(to).toBe(`orders+xyz789-${token}@example.test`);
    expect(parseReplyAddress(to.toUpperCase(), "example.test")).toEqual({ code: "XYZ789", token });
  });

  it("refuses other domains, other mailboxes and malformed tokens", () => {
    const token = "a".repeat(32);
    expect(parseReplyAddress(`orders+xyz789-${token}@elsewhere.test`, "example.test")).toBeNull();
    expect(parseReplyAddress(`reports+xyz789-${token}@example.test`, "example.test")).toBeNull();
    expect(parseReplyAddress(`orders+xyz789-${token.slice(1)}@example.test`, "example.test")).toBeNull();
    expect(parseReplyAddress(`orders+xyz7o9-${token}@example.test`, "example.test")).toBeNull();
    expect(parseReplyAddress(`orders@example.test`, "example.test")).toBeNull();
    expect(parseReplyAddress(`orders+xyz789-${token}@example.test`, "")).toBeNull();
  });

  it("spots out-of-office replies and other automatic mail", () => {
    expect(isAutomatic(new Headers())).toBe(false);
    expect(isAutomatic(new Headers({ "Auto-Submitted": "no" }))).toBe(false);
    expect(isAutomatic(new Headers({ "Auto-Submitted": "auto-replied" }))).toBe(true);
    expect(isAutomatic(new Headers({ "X-Autoreply": "yes" }))).toBe(true);
    expect(isAutomatic(new Headers({ Precedence: "bulk" }))).toBe(true);
  });

  it("reads HTML-only mail as text, without the quoted part", () => {
    expect(bodyText({ text: "Corona holds", html: "<p>ignored</p>" })).toBe("Corona holds");
    const html = "<div>Corona to Kestrel<br>Helios &amp; friends</div><blockquote><p>Corona: can move to Helios Prime</p></blockquote>";
    expect(bodyText({ html }).trim()).toBe("Corona to Kestrel\nHelios & friends");
  });
});

describe("the emails", () => {
  it("puts the reply marker first and explains how to reply, only when replies are taken", () => {
    const m = started(60);
    const withReply = turnReport(m, THE_RIM, "solar", "orders+xyz789-token@example.test");
    expect(withReply.text.split("\n")[0]).toContain(REPLY_MARKER);
    expect(withReply.subject).toMatch(/^Round 1 of \d+ in match XYZ789: orders due .+ UTC$/);
    expect(withReply.text).toContain("HOW TO GIVE ORDERS");
    expect(withReply.text).toContain("Helios Prime holds");

    const noReply = turnReport(m, THE_RIM, "solar", null);
    expect(noReply.text).not.toContain(REPLY_MARKER);
    expect(noReply.text).not.toContain("HOW TO GIVE ORDERS");
  });

  it("sends a final report with the result and the replay link", () => {
    const m = started();
    const over: MatchRecord = { ...m, state: { ...m.state, status: "finished", winners: ["solar"] } };
    const report = turnReport(over, THE_RIM, "ultraviolet", null);
    expect(report.subject).toMatch(/^Match XYZ789 is over: .+ wins$/);
    expect(report.text).toContain("https://example.test/api/matches/XYZ789/replay");
  });

  it("answers a reply with what was sealed, or why nothing was", () => {
    const ok = receipt({ code: "XYZ789", round: 3, subject: "Round 3", understood: ["Corona holds"], deadline: NOW });
    expect(ok.subject).toBe("Re: Round 3");
    expect(ok.text).toContain("Sealed your orders for round 3");
    const bad = receipt({ code: "XYZ789", round: 3, subject: "Re: Round 3", problems: ['"x": nope'] });
    expect(bad.subject).toBe("Re: Round 3");
    expect(bad.text).toContain("weren't sealed");
  });

  it("links to the confirm page, and puts an unsubscribe link and the privacy note on everything else", () => {
    expect(confirmation("https://example.test", "tok").text).toContain("https://example.test/email/confirm?token=tok");
    const footed = withFooter(render("Hi", [{ p: "Body" }]), "https://example.test", "stop-tok");
    expect(footed.text).toContain("https://example.test/email/stop?token=stop-tok");
    expect(footed.html).toContain("https://example.test/privacy");
  });

  it("escapes HTML in everything it renders", () => {
    expect(render("s", [{ p: '<script>"x"</script>' }]).html).toContain("&lt;script&gt;&quot;x&quot;&lt;/script&gt;");
  });
});
