// Chapter 2: players. A player is a callsign kept in D1, and a browser signs
// in with a session cookie. Sign-up is protected by Turnstile.
//
// There are no passwords. The session cookie is the only credential, so a
// callsign belongs to the browser that created it.

import type { Player } from "../shared/api";
import { randomToken, sha256 } from "./crypto";
import { publishLeaderboard } from "./history";
import { SQL } from "./sql";
import type { Tracer } from "./trace";

export const SESSION_COOKIE = "doe_session";
/** A year. Signing out deletes the session row, which ends it sooner. */
export const SESSION_MAX_AGE = 60 * 60 * 24 * 365;

export type CallsignCheck = { ok: true; callsign: string; key: string } | { ok: false; error: string };

/** 3 to 20 characters: letters, digits, spaces, dashes and underscores, starting and ending with a letter or digit. */
export function checkCallsign(raw: string): CallsignCheck {
  const callsign = raw.replace(/\s+/g, " ").trim();
  if (callsign.length < 3 || callsign.length > 20) return { ok: false, error: "Callsigns are 3 to 20 characters" };
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9 _-]*[A-Za-z0-9])?$/.test(callsign)) {
    return { ok: false, error: "Use letters, digits, spaces, dashes and underscores, starting and ending with a letter or digit" };
  }
  return { ok: true, callsign, key: callsign.toLowerCase() };
}

/** Thrown by sign-up and by Turnstile checks. */
export class SignUpError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 409 | 503,
  ) {
    super(message);
  }
}

interface SiteverifyResult {
  success: boolean;
  "error-codes"?: string[];
  action?: string;
  hostname?: string;
  metadata?: { result_with_testing_key?: boolean };
}

// #region snippet:turnstile-verify
/**
 * Asks Turnstile whether the token from the browser is real. The widget in the
 * browser proves nothing on its own: only this server-side check does. Tokens
 * last five minutes and can be redeemed once. `action` names the form the widget
 * was drawn in: sign-up, email confirmation or a busy match creation form.
 */
export async function verifyTurnstile(env: Env, token: string, ip: string | null, hostname: string, action: "signup" | "email" | "match"): Promise<void> {
  let result: SiteverifyResult;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token, remoteip: ip ?? undefined }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`siteverify answered ${res.status}`);
    result = (await res.json()) as SiteverifyResult;
  } catch {
    // Never let a sign-up through unchecked, but don't blame the player for an outage either.
    throw new SignUpError("Couldn't reach Turnstile to check the form. Try again in a moment", 503);
  }
  if (!result.success) {
    throw new SignUpError(`The Turnstile check failed (${(result["error-codes"] ?? []).join(", ") || "no reason given"})`, 403);
  }
  // Real tokens also say which form and which site they were issued for. Test keys don't.
  if (!result.metadata?.result_with_testing_key && (result.action !== action || result.hostname !== hostname)) {
    throw new SignUpError("That Turnstile token was issued for a different form or site", 403);
  }
}
// #endregion

// #region snippet:sign-up
/** Creates the player and their first session in one D1 batch, which runs as a single transaction. */
export async function signUp(env: Env, callsign: string, key: string): Promise<{ player: Player; token: string }> {
  const player: Player = { id: crypto.randomUUID(), callsign };
  const token = randomToken();
  const now = Date.now();
  try {
    await env.DB.batch([
      env.DB.prepare(SQL.insertPlayer).bind(player.id, callsign, key, now),
      env.DB.prepare(SQL.insertSession).bind(await sha256(token), player.id, now),
    ]);
  } catch (err) {
    // The UNIQUE constraint on callsign_key decides who gets a name, even if two people race for it.
    if (String(err).includes("UNIQUE constraint failed: players.callsign_key")) {
      throw new SignUpError(`The callsign ${callsign} is taken`, 409);
    }
    throw err;
  }
  return { player, token };
}
// #endregion

/** The signed-in player for a session cookie, or null. One indexed D1 read. */
export async function playerForSession(env: Env, token: string | undefined, trace: Tracer): Promise<Player | null> {
  if (!token) {
    trace.step("Worker", "No session cookie", "playing as a guest");
    return null;
  }
  const hash = await sha256(token);
  const player = await trace.timeAsync(
    "D1",
    "Looked up the session",
    () => env.DB.prepare(SQL.playerBySession).bind(hash, Date.now() - SESSION_MAX_AGE * 1000).first<Player>(),
    (p) => (p ? `signed in as ${p.callsign}` : "no such session"),
  );
  return player ?? null;
}

export async function endSession(env: Env, token: string, trace: Tracer): Promise<void> {
  const hash = await sha256(token);
  await trace.timeAsync("D1", "Deleted the session", () => env.DB.prepare(SQL.deleteSession).bind(hash).run(), (r) =>
    r.meta.changes ? "1 row" : "it was already gone",
  );
}

// #region snippet:delete-player
/**
 * Chapter 3: deletes a player and everything kept about them in D1. One batch, so
 * it all goes or none of it does. The leaderboard in KV is republished without them.
 */
export async function deletePlayer(env: Env, playerId: string, trace: Tracer): Promise<void> {
  await trace.timeAsync(
    "D1",
    "Deleted the player, their results, sessions and email address",
    () => env.DB.batch([env.DB.prepare(SQL.deletePlayerResults).bind(playerId), env.DB.prepare(SQL.deletePlayer).bind(playerId)]),
    () => "one batch",
  );
  await publishLeaderboard(env, trace);
}
// #endregion
