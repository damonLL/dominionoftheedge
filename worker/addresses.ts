// Chapter 3: a player's email address, for turn reports.
//
// Adding one queues a confirmation email. Nothing else is sent to the address
// until the link in it is used, so nobody can sign someone else up for mail.
// Every email after that carries an unsubscribe link, and removing the address
// deletes it from D1 straight away.

import type { EmailStatus, Player } from "../shared/api";
import { randomToken, sha256 } from "./crypto";
import { queueMail } from "./mail";
import { SQL } from "./sql";
import type { Tracer } from "./trace";

/** One confirmation email per player per 10 minutes. */
export const CONFIRM_COOLDOWN_MS = 10 * 60_000;
/** Confirmation links stop working after a day. */
export const CONFIRM_TTL_MS = 24 * 60 * 60_000;

export class AddressError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 429,
  ) {
    super(message);
  }
}

// #region snippet:set-email
export async function setEmail(env: Env, player: Player, address: string, origin: string, trace: Tracer): Promise<EmailStatus> {
  const token = randomToken();
  const now = Date.now();
  const { meta } = await trace.timeAsync(
    "D1",
    "Saved the address, unconfirmed",
    async () =>
      env.DB.prepare(SQL.setEmail)
        .bind(player.id, address, await sha256(token), now, randomToken(), now - CONFIRM_COOLDOWN_MS)
        .run(),
    (r) => (r.meta.changes ? "1 row" : "0 rows: a confirmation email went out in the last 10 minutes"),
  );
  if (!meta.changes) throw new AddressError("A confirmation email went out in the last 10 minutes. Wait a few minutes, then try again.", 429);
  // The link carries the token. D1 only has its hash, like seat tokens and sessions.
  await queueMail(env, [{ kind: "confirm", to: address, origin, token }], trace, "Queued the confirmation email");
  return { address, confirmed: false };
}
// #endregion

export async function confirmEmail(env: Env, token: string, trace: Tracer): Promise<string> {
  const now = Date.now();
  const row = await trace.timeAsync(
    "D1",
    "Confirmed the address",
    async () => env.DB.prepare(SQL.confirmEmail).bind(await sha256(token), now, now - CONFIRM_TTL_MS).first<{ address: string }>(),
    (r) => (r ? "turn reports are on" : "no such link, or it's older than a day"),
  );
  if (!row) throw new AddressError("That link has expired or was already used. Add your address again to get a new one.", 404);
  return row.address;
}

export async function emailStatus(env: Env, playerId: string, trace: Tracer): Promise<EmailStatus | null> {
  const row = await trace.timeAsync(
    "D1",
    "Read your email address",
    () => env.DB.prepare(SQL.emailStatus).bind(playerId).first<{ address: string; confirmedAt: number | null }>(),
    (r) => (r ? (r.confirmedAt ? "confirmed" : "waiting for confirmation") : "none added"),
  );
  return row ? { address: row.address, confirmed: row.confirmedAt !== null } : null;
}

export async function removeEmail(env: Env, playerId: string, trace: Tracer): Promise<void> {
  await trace.timeAsync("D1", "Deleted your email address", () => env.DB.prepare(SQL.deleteEmail).bind(playerId).run(), (r) =>
    r.meta.changes ? "1 row" : "there wasn't one",
  );
}

/** From the link in an email, or a mail app's unsubscribe button. No session needed: the token is the proof. */
export async function unsubscribe(env: Env, token: string, trace: Tracer): Promise<boolean> {
  const row = await trace.timeAsync(
    "D1",
    "Deleted the address",
    () => env.DB.prepare(SQL.unsubscribe).bind(token).first<{ player_id: string }>(),
    (r) => (r ? "no more email" : "it was already gone"),
  );
  return row !== null;
}
