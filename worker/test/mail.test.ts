// Chapter 3: the queue consumer, with Email Service and D1 replaced by stand-ins.

import { describe, expect, it, vi } from "vitest";
import { deliverMail, type MailMessage } from "../mail";

const content = { subject: "Round 2", text: "Body\n", html: "<p>Body</p>" };

function setup(opts: { address?: { address: string; unsubscribeToken: string } | null; sendError?: string } = {}) {
  const sent: Record<string, unknown>[] = [];
  const env = {
    EMAIL_DOMAIN: "example.test",
    EMAIL: {
      send: vi.fn(async (m: Record<string, unknown>) => {
        if (opts.sendError) throw Object.assign(new Error(opts.sendError), { code: opts.sendError });
        sent.push(m);
      }),
    },
    DB: { prepare: () => ({ bind: () => ({ first: async () => (opts.address === undefined ? { address: "kite@example.test", unsubscribeToken: "u1" } : opts.address) }) }) },
  } as unknown as Env;
  const message = (body: MailMessage, attempts = 1) => ({ body, attempts, ack: vi.fn(), retry: vi.fn() });
  return { env, sent, message };
}

const run = (env: Env, ...messages: ReturnType<ReturnType<typeof setup>["message"]>[]) =>
  deliverMail({ messages } as unknown as MessageBatch<MailMessage>, env);

describe("the mail queue consumer", () => {
  it("sends a report to the confirmed address, with one-click unsubscribe and threading", async () => {
    const { env, sent, message } = setup();
    const m = message({ kind: "receipt", playerId: "p1", origin: "https://game.test", content, inReplyTo: "<abc@mail.test>" });
    await run(env, m);
    expect(m.ack).toHaveBeenCalled();
    expect(sent[0]).toMatchObject({
      from: { name: "Dominion of the Edge", email: "reports@example.test" },
      to: "kite@example.test",
      headers: {
        "List-Unsubscribe": "<https://game.test/api/email/unsubscribe?token=u1>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        "In-Reply-To": "<abc@mail.test>",
      },
    });
    expect(sent[0]!.text).toContain("https://game.test/email/stop?token=u1");
  });

  it("leaves out headers Email Service would refuse: an http link and a malformed message ID", async () => {
    const { env, sent, message } = setup();
    await run(env, message({ kind: "receipt", playerId: "p1", origin: "http://localhost:5173", content, inReplyTo: "no brackets" }));
    expect(sent[0]!.headers).toEqual({});
  });

  it("skips a player with no confirmed address, without retrying", async () => {
    const { env, sent, message } = setup({ address: null });
    const m = message({ kind: "report", playerId: "p1", origin: "https://game.test", content });
    await run(env, m);
    expect(sent).toEqual([]);
    expect(m.ack).toHaveBeenCalled();
  });

  it("drops a message Email Service will never accept", async () => {
    const { env, message } = setup({ sendError: "E_RECIPIENT_PLAN_RESTRICTED" });
    const m = message({ kind: "report", playerId: "p1", origin: "https://game.test", content });
    await run(env, m);
    expect(m.ack).toHaveBeenCalled();
    expect(m.retry).not.toHaveBeenCalled();
  });

  it("retries anything else, waiting longer each time", async () => {
    const { env, message } = setup({ sendError: "E_RATE_LIMIT_EXCEEDED" });
    const first = message({ kind: "confirm", to: "new@example.test", origin: "https://game.test", token: "t" }, 1);
    const third = message({ kind: "confirm", to: "new@example.test", origin: "https://game.test", token: "t" }, 3);
    await run(env, first, third);
    expect(first.retry).toHaveBeenCalledWith({ delaySeconds: 30 });
    expect(third.retry).toHaveBeenCalledWith({ delaySeconds: 120 });
    expect(first.ack).not.toHaveBeenCalled();
  });
});
