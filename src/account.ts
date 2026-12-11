// Who this browser is signed in as. Chapter 2.
//
// There is no password and no token in JavaScript: the session is an HttpOnly
// cookie that the browser sends with every /api request. This store only keeps
// what GET /api/me said, so every screen can show the same answer.

import { useSyncExternalStore } from "react";
import type { Player } from "../shared/api";
import { api } from "./api";

export interface Account {
  status: "loading" | "ready" | "offline";
  player: Player | null;
  /** Null when the server has no Turnstile keys, which turns sign-up off. */
  turnstileSiteKey: string | null;
}

let account: Account = { status: "loading", player: null, turnstileSiteKey: null };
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
    set({ status: "ready", player: res.player, turnstileSiteKey: res.turnstileSiteKey });
  } catch {
    // Guests can still play, so a failed lookup only hides the account features.
    set({ status: "offline", player: null });
  }
}

export function signedIn(player: Player): void {
  set({ player });
}

export async function signOut(): Promise<void> {
  await api.signOut();
  set({ player: null });
}
