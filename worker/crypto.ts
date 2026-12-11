// Random tokens and hashes, used for seat tokens (Chapter 1) and session
// cookies (Chapter 2). Only the hash of a token is ever stored.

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
