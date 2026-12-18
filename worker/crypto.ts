// Random tokens and hashes, used for seat tokens (Chapter 1) and session
// cookies (Chapter 2). Only the hash of a token is ever stored.

// Codes skip 0, O, 1 and I so they're easy to read out loud.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function newCode(): string {
  return [...crypto.getRandomValues(new Uint8Array(6))].map((b) => ALPHABET[b % ALPHABET.length]).join("");
}

// #region snippet:do-token
/** 32 random bytes, base64url. Handed to the player once; only its hash is stored. */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
// #endregion

/**
 * Chapter 3: 20 random bytes as 32 lower-case base32 characters, for reply addresses.
 * Lower case because some mail servers change the case of an address.
 */
export function mailToken(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of crypto.getRandomValues(new Uint8Array(20))) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}
