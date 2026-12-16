// Chapter 3: outgoing email goes through a queue.
//
// Whoever wants an email sent (a match's Durable Object resolving a round, the
// Worker answering a request) puts a message on the queue and carries on. This
// Worker's queue() handler receives the messages in batches and sends each one
// with Email Service. If sending fails for a reason that might pass, the message
// is retried later, so an email outage never holds up a round.

import type { EmailContent } from "./reports";
import { confirmation, withFooter } from "./reports";
import { SQL } from "./sql";
import type { Tracer } from "./trace";

export type MailMessage =
  /** To an address that isn't confirmed yet, so it travels with the message. */
  | { kind: "confirm"; to: string; origin: string; token: string }
  /** To a player. The address is looked up when sending, so removing it stops mail already queued. */
  | { kind: "report" | "receipt"; playerId: string; origin: string; content: EmailContent; replyTo?: string | null; inReplyTo?: string | null };

// #region snippet:mail-produce
/** Puts emails on the queue. One call, however many messages, and no waiting for them to be sent. */
export async function queueMail(env: Env, messages: MailMessage[], trace: Tracer, label: string): Promise<void> {
  if (messages.length === 0) return;
  await trace.timeAsync("Queues", label, () => env.MAIL.sendBatch(messages.map((body) => ({ body }))), () =>
    "the queue consumer sends them, so this didn't wait for email",
  );
}
// #endregion

/**
 * Errors that will happen again however many times we retry, so the message is dropped.
 * Anything else (E_RATE_LIMIT_EXCEEDED, E_EMAIL_SENDING_NOT_READY, E_INTERNAL_SERVER_ERROR,
 * a network error) is retried. The full list is in the Email Service Workers API docs.
 */
const PERMANENT = new Set([
  "E_VALIDATION_ERROR",
  "E_FIELD_MISSING",
  "E_TOO_MANY_RECIPIENTS",
  "E_TOO_MANY_ATTACHMENTS",
  "E_SENDER_NOT_VERIFIED",
  "E_SENDER_DOMAIN_NOT_AVAILABLE",
  "E_SENDER_DOMAIN_NOT_CONFIGURED",
  "E_RECIPIENT_NOT_ALLOWED",
  // Workers Free can only send to verified destination addresses in the account.
  "E_RECIPIENT_PLAN_RESTRICTED",
  "E_RECIPIENT_SUPPRESSED",
  "E_ACCOUNT_SUSPENDED",
  "E_DELIVERY_FAILED",
  // The quota resets tomorrow, long after the queue's last retry, and a turn report would be stale by then.
  "E_DAILY_LIMIT_EXCEEDED",
  "E_CONTENT_TOO_LARGE",
  "E_HEADER_NOT_ALLOWED",
  "E_HEADER_USE_API_FIELD",
  "E_HEADER_VALUE_INVALID",
  "E_HEADER_VALUE_TOO_LONG",
  "E_HEADER_NAME_INVALID",
  "E_HEADERS_TOO_LARGE",
  "E_HEADERS_TOO_MANY",
]);

// #region snippet:mail-consume
/** The queue() handler. Each message is acknowledged, retried later or dropped on its own. */
export async function deliverMail(batch: MessageBatch<MailMessage>, env: Env): Promise<void> {
  for (const msg of batch.messages) {
    try {
      const outcome = await deliver(env, msg.body);
      log({ event: `mail_${outcome}`, kind: msg.body.kind, attempts: msg.attempts });
      msg.ack();
    } catch (err) {
      const code = (err as { code?: string }).code ?? "";
      if (PERMANENT.has(code)) {
        log({ event: "mail_dropped", kind: msg.body.kind, code });
        msg.ack();
      } else {
        // 30 s, 1 min, 2 min... The queue gives up after max_retries (wrangler.jsonc).
        log({ event: "mail_retry", kind: msg.body.kind, code, attempts: msg.attempts });
        msg.retry({ delaySeconds: Math.min(600, 30 * 2 ** (msg.attempts - 1)) });
      }
    }
  }
}

async function deliver(env: Env, mail: MailMessage): Promise<"sent" | "skipped"> {
  if (!env.EMAIL_DOMAIN) return "skipped";
  const from = { name: "Dominion of the Edge", email: `reports@${env.EMAIL_DOMAIN}` };

  if (mail.kind === "confirm") {
    await env.EMAIL.send({ from, to: mail.to, ...confirmation(mail.origin, mail.token) });
    return "sent";
  }

  // No confirmed address (never added, removed, or the player was deleted): nothing to do.
  const to = await env.DB.prepare(SQL.deliverableEmail).bind(mail.playerId).first<{ address: string; unsubscribeToken: string }>();
  if (!to) return "skipped";

  const headers: Record<string, string> = {};
  // One-click unsubscribe (RFC 8058): mail apps show their own button, which POSTs to this URL.
  // Email Service only accepts an HTTPS link here, so local dev (http://localhost) leaves it out.
  if (mail.origin.startsWith("https://")) {
    headers["List-Unsubscribe"] = `<${mail.origin}/api/email/unsubscribe?token=${to.unsubscribeToken}>`;
    headers["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
  }
  // Threads the receipt under the reply it answers. A malformed value would fail the send, so check it.
  const inReplyTo = mail.inReplyTo?.trim();
  if (inReplyTo && /^<[^<>\s]{1,900}>$/.test(inReplyTo)) {
    headers["In-Reply-To"] = inReplyTo;
    headers["References"] = inReplyTo;
  }
  await env.EMAIL.send({
    from,
    to: to.address,
    replyTo: mail.replyTo ?? undefined,
    headers,
    ...withFooter(mail.content, mail.origin, to.unsubscribeToken),
  });
  return "sent";
}
// #endregion

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify(fields));
}
