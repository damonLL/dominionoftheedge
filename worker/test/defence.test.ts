import { expect, it } from "vitest";
import { THE_RIM } from "../../engine";
import { DAY, expiresAt, messageWindow, sameOrigin, socketToken } from "../defence";
import { claimSeat, lockOrders, newMatch, wakeAt } from "../match-logic";

function lobby(deadlineMinutes?: number) {
  const m = newMatch(THE_RIM, { mode: "online", creatorFaction: "solar", commanders: {}, factions: ["solar", "cobalt"], deadlineMinutes }, "ABC234", "hash", 10);
  m.budget = { owner: "test", guest: true };
  return m;
}

it("changes an expiry alarm into a deadline or an idle clock as appropriate", () => {
  const timed = lobby(5);
  expect(wakeAt(timed)).toBe(10 + 7 * DAY);
  const active = claimSeat(timed, "cobalt", "Kite", "token", DAY);
  expect(expiresAt(active)).toBeNull();
  expect(wakeAt(active)).toBe(DAY + 300000);
  const untimed = claimSeat(lobby(), "cobalt", "Kite", "token", DAY);
  expect(wakeAt(untimed)).toBe(31 * DAY);
  const { match } = lockOrders(THE_RIM, untimed, ["solar"], { solar: [] }, 4 * DAY);
  expect(wakeAt(match)).toBe(34 * DAY);
  expect(expiresAt({ ...match, tournament: { id: "cup", stage: 1, slot: 1 } })).toBeNull();
  expect(expiresAt({ ...match, state: { ...match.state, status: "finished" } })).toBeNull();
  expect(expiresAt({ ...match, budget: undefined })).toBeNull();
});

it("bounds a socket window and resets it on the boundary", () => {
  const full = { count: 30, since: 10 };
  expect(messageWindow(full, 10009)).toBeNull();
  expect(messageWindow(full, 10010)).toEqual({ since: 10010, count: 1 });
});

it("checks the browser origin and reads the seat only from the negotiated protocol list", () => {
  const token = "a".repeat(43);
  const req = new Request("https://game.example/socket", { headers: { Origin: "https://game.example", "Sec-WebSocket-Protocol": `doe.v1, seat.${token}` } });
  expect(socketToken(req)).toBe(token);
  expect(sameOrigin(req)).toBe(true);
  expect(sameOrigin(new Request(req.url, { headers: { Origin: "https://other.example" } }))).toBe(false);
  expect(socketToken(new Request(req.url))).toBeNull();
});
