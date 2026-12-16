// Chapter 3: orders by email.
//
// Every turn report has its own reply address, orders+<match>-<token>@<domain>.
// Email Routing hands mail for orders@ to this Worker's email() handler; with
// subaddressing on, the part after the + survives in message.to. The handler
// reads the email and passes the orders to the match's Durable Object, which
// checks the token and the sender before sealing anything.

import PostalMime from "postal-mime";
import type { EmailContent } from "./reports";
import { withinMailLimit } from "./limits";
import { queueMail } from "./mail";
import { Tracer } from "./trace";

export const ORDERS_MAILBOX = "orders";

export function replyAddress(domain: string, code: string, token: string): string {
  return `${ORDERS_MAILBOX}+${code.toLowerCase()}-${token}@${domain}`;
}

/** The match code and token in a reply address, or null if it isn't one of ours. */
export function parseReplyAddress(to: string, domain: string): { code: string; token: string } | null {
  const m = /^orders\+([a-hj-np-z2-9]{6})-([a-z2-7]{32})@(.+)$/i.exec(to.trim());
  if (!m || !domain || m[3]!.toLowerCase() !== domain.toLowerCase()) return null;
  return { code: m[1]!.toUpperCase(), token: m[2]!.toLowerCase() };
}

/** Out-of-office replies and other automatic mail. Answering them could start a loop. */
export function isAutomatic(headers: Headers): boolean {
  const submitted = headers.get("auto-submitted");
  if (submitted && submitted.toLowerCase() !== "no") return true;
  if (headers.has("x-autoreply") || headers.has("x-autorespond")) return true;
  return /^(bulk|junk|list|auto_reply)$/i.test(headers.get("precedence") ?? "");
}

/** Plain text of the email. HTML-only mail is reduced to text the parser can read. */
export function bodyText(email: { text?: string; html?: string }): string {
  if (email.text?.trim()) return email.text;
  return (email.html ?? "")
    .replace(/<blockquote[\s\S]*?<\/blockquote>/gi, "\n")
    .replace(/<(br|\/p|\/div|\/li|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

/** What the match's Durable Object decided about an emailed reply. */
export type EmailOrdersResult =
  | { ok: false; reason: string }
  | { ok: true; playerId: string; origin: string; receipt: EmailContent };

// #region snippet:mail-receive
export async function receiveOrders(message: ForwardableEmailMessage, env: Env): Promise<void> {
  const to = parseReplyAddress(message.to, env.EMAIL_DOMAIN);
  // setReject answers the sending server with an error, so the sender gets a bounce from
  // their own provider. Nothing is sent from this domain to an address we can't vouch for.
  if (!to) return message.setReject("There's no commander at this address");
  if (message.rawSize > 512 * 1024) return message.setReject("That email is too large");
  if (isAutomatic(message.headers)) return log({ event: "orders_email_ignored", reason: "automatic reply" });

  const sender = message.from.toLowerCase();
  if (!(await withinMailLimit(env, sender))) return message.setReject("Too many emails from this address. Try again in a minute");

  const trace = new Tracer(null);
  trace.step("Email Routing", "Received a reply to a turn report", `match ${to.code}, routed to this Worker's email() handler`);
  // message.raw can only be read once, so buffer it and parse that.
  const email = await PostalMime.parse(await new Response(message.raw).arrayBuffer());
  const text = bodyText(email);
  trace.step("Worker", "Read the email with postal-mime", `${text.split("\n").length} lines`);

  const result: EmailOrdersResult = await env.MATCH.getByName(to.code).ordersByEmail({
    token: to.token,
    from: sender,
    subject: email.subject ?? "",
    text,
    steps: trace.finish().steps,
  });
  if (!result.ok) return message.setReject(result.reason);

  await queueMail(
    env,
    [{ kind: "receipt", playerId: result.playerId, origin: result.origin, content: result.receipt, inReplyTo: email.messageId ?? null }],
    new Tracer(null),
    "Queued the receipt",
  );
  log({ event: "orders_email_handled", code: to.code });
}
// #endregion

function log(fields: Record<string, unknown>): void {
  console.log(JSON.stringify(fields));
}
