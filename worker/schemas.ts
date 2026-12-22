// Request validation. Anything arriving over the network is untrusted, so
// the Worker checks its shape with zod before the engine sees it.

import { z } from "zod";
import { FACTION_IDS, type FactionId } from "../engine";

const id = z.string().min(1).max(40);
const factionId = z.enum(FACTION_IDS as [FactionId, ...FactionId[]]);

export const orderSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hold"), fleet: id }),
  z.object({ type: z.literal("move"), fleet: id, to: id }),
  z.object({ type: z.literal("support"), fleet: id, target: id, to: id.optional() }),
]);

const submissionsSchema = z.partialRecord(factionId, z.array(orderSchema).max(100));
const commander = z.string().max(40);

// Chapter 1: the browser no longer sends a game state. These are everything it can send.

export const createMatchSchema = z
  .object({
    mode: z.enum(["local", "online"]),
    turnstile: z.string().min(1).max(2048).optional(),
    factions: z.array(factionId).min(2).max(4),
    maxRounds: z.int().min(2).max(50).optional(),
    commanders: z.partialRecord(factionId, commander).default({}),
    creatorFaction: factionId.optional(),
    // Chapter 3: from one minute (to watch an alarm fire) to a week.
    deadlineMinutes: z.int().min(1).max(7 * 24 * 60).optional(),
    // Chapter 4: seats for AI commanders. match-logic.ts checks that a person keeps at least one.
    ai: z.array(factionId).max(3).optional(),
  })
  .refine((m) => new Set(m.factions).size === m.factions.length, { message: "Each faction can only be picked once" })
  .refine((m) => (m.ai ?? []).every((f) => m.factions.includes(f)), { message: "An AI seat has to be one of the factions in play" });

export const joinSchema = z.object({ faction: factionId, commander });

// Chapter 2. The callsign's rules are checked in players.ts; this only bounds the size.
export const signUpSchema = z.object({ callsign: z.string().max(40), turnstile: z.string().min(1).max(2048) });

// Chapter 3. Addresses are compared in lower case, so store them that way.
export const setEmailSchema = z.object({
  email: z.email().max(254).transform((e) => e.toLowerCase()),
  turnstile: z.string().min(1).max(2048),
});
export const confirmEmailSchema = z.object({ token: z.string().min(20).max(100) });

export const clientMessageSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("lock"), submissions: submissionsSchema }),
  z.object({ type: z.literal("unlock"), faction: factionId }),
  // Chapter 4. Longer text is cut to 200 characters after cleaning; this only bounds the size.
  z.object({ type: z.literal("say"), faction: factionId, text: z.string().min(1).max(1000) }),
]);
