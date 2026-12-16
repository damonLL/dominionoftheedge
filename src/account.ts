// Who this browser is signed in as. Chapter 2.
//
// There is no password and no token in JavaScript: the session is an HttpOnly
// cookie that the browser sends with every /api request. This store only keeps
// what GET /api/me said, so every screen can show the same answer.

import { useSyncExternalStore } from "react";
import type { EmailStatus, Player } from "../shared/api";
import { api } from "./api";

export interface Account {
  status: "loading" | "ready" | "offline";
  player: Player | null;
  /** Null when the server has no Turnstile keys, which turns sign-up off. */
  turnstileSiteKey: string | null;
  /** Chapter 3: the server can send turn reports. */
  mail: boolean;
  /** Chapter 3: the player's email address, if they added one. */
  email: EmailStatus | null;
}

let account: Account = { status: "loading", player: null, turnstileSiteKey: null, mail: false, email: null };
const listeners = new Set<() => void>();

function set(patch: Partial<Account>): void {
  account = { ...account, ...patch };
  for (const l of listeners) l();
}

export function useAccount(): Account {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => account,
  );
}

export async function loadAccount(): Promise<void> {
  try {
    const res = await api.me();
    set({ status: "ready", player: res.player, turnstileSiteKey: res.turnstileSiteKey, mail: res.mail, email: res.email });
  } catch {
    // Guests can still play, so a failed lookup only hides the account features.
    set({ status: "offline", player: null, email: null });
  }
}

export function signedIn(player: Player): void {
  set({ player });
}

export async function signOut(): Promise<void> {
  await api.signOut();
  set({ player: null, email: null });
}

/** Chapter 3. */
export function emailChanged(email: EmailStatus | null): void {
  set({ email });
}

/** Chapter 3: deletes the player and everything kept about them, then carries on as a guest. */
export async function deletePlayer(): Promise<void> {
  await api.deletePlayer();
  set({ player: null, email: null });
}
