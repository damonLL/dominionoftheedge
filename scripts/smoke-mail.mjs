// End-to-end check of Chapter 3: deadlines, email, the queue, R2 and rate limits.
//
//   node scripts/smoke-mail.mjs http://localhost:5173        # full run, takes about two minutes
//   node scripts/smoke-mail.mjs https://dominionoftheedge.dev
//
// Locally nothing is really sent. Wrangler saves each email under
// .wrangler/tmp/email/, so the script reads confirmation links and reply
// addresses from there, and delivers replies to the Worker's email() handler
// through the dev server's /cdn-cgi/local/email endpoint. Run it from the
// repo root, with EMAIL_DOMAIN set (DOE_EMAIL_DOMAIN in .env) and the local
// migrations applied.
//
// The full run plays a two-round match with a one-minute deadline, so it waits
// for the alarm. It ends by tripping the rate limit, so the dev server refuses
// changes from this machine for a minute afterwards.
//
// Against a deployed copy it only makes requests that change nothing.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const BASE = (process.argv[2] ?? "http://localhost:5173").replace(/\/$/, "");
const WS_BASE = BASE.replace(/^http/, "ws");
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)/.test(BASE);
const DUMMY = "XXXX.DUMMY.TOKEN.XXXX";
const MAIL_DIR = ".wrangler/tmp/email";
let failures = 0;

const check = (ok, label, extra = "") => {
  console.log(`${ok ? "  ok  " : "  FAIL"} ${label}${extra ? `  (${extra})` : ""}`);
  if (!ok) failures++;
};

function client() {
  let cookie = "";
  return {
    async api(method, path, body, headers = {}) {
      const res = await fetch(BASE + path, {
        method,
        headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
      for (const c of res.headers.getSetCookie?.() ?? []) {
        if (c.startsWith("doe_session=")) cookie = c.split(";")[0].endsWith("=") ? "" : c.split(";")[0];
      }
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, headers: res.headers, json, text };
    },
  };
}

function connect(code, token) {
  const ws = new WebSocket(`${WS_BASE}/api/matches/${code}/socket?token=${encodeURIComponent(token)}`);
  const inbox = [];
  const waiters = [];
  ws.addEventListener("message", (e) => {
    const msg = JSON.parse(e.data);
    const i = waiters.findIndex((w) => w.match(msg));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  });
  const next = (match, ms = 8000) => {
    const i = inbox.findIndex(match);
    if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
    return new Promise((resolve, reject) => {
      const w = { match, resolve };
      waiters.push(w);
      setTimeout(() => {
        const j = waiters.indexOf(w);
        if (j >= 0) waiters.splice(j, 1);
        reject(new Error("timed out waiting for a message"));
      }, ms);
    });
  };
  const opened = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", () => reject(new Error("socket error")), { once: true });
  });
  return { ws, opened, next, send: (m) => ws.send(JSON.stringify(m)) };
}

// --- Local email: read what Wrangler saved, and deliver replies to email(). ---

const started = Date.now();
const seen = new Set();

/** Text bodies of emails saved since the script started, oldest first. */
function savedEmails() {
  let files = [];
  try {
    files = readdirSync(MAIL_DIR, { recursive: true })
      .map(String)
      .filter((f) => f.includes("email-text") && f.endsWith(".txt"))
      .map((f) => join(MAIL_DIR, f));
  } catch {
    return [];
  }
  return files
    .map((f) => ({ f, t: statSync(f).mtimeMs }))
    .filter((x) => x.t >= started - 1000)
    .sort((a, b) => a.t - b.t)
    .map((x) => ({ file: x.f, text: readFileSync(x.f, "utf8") }));
}

/** Waits for a new email whose text passes `match`. Each email is handed out once. */
async function waitForEmail(match, ms = 15000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const found = savedEmails().find((e) => !seen.has(e.file) && match(e.text));
    if (found) {
      seen.add(found.file);
      return found.text;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return null;
}

let mailCount = 0;
/** Delivers an email to the Worker's email() handler, as Email Routing would. */
async function deliver(from, to, subject, body, extraHeaders = "") {
  const headers = [
    `From: <${from}>`,
    `To: <${to}>`,
    `Subject: ${subject}`,
    `Message-ID: <smoke-${Date.now()}-${++mailCount}@example.test>`,
    `Date: ${new Date().toUTCString()}`,
    "Content-Type: text/plain; charset=utf-8",
    ...(extraHeaders ? [extraHeaders] : []),
  ];
  const raw = `${headers.join("\r\n")}\r\n\r\n${body.replace(/\n/g, "\r\n")}`;
  const res = await fetch(`${BASE}/cdn-cgi/local/email?${new URLSearchParams({ from, to })}`, { method: "POST", body: raw });
  return { status: res.status, text: await res.text() };
}

const link = (text, path) => new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`).exec(text ?? "")?.[1] ?? null;
const replyTo = (text) => /Replies go to (orders\+[^\s,]+@[^\s,]+?),/.exec(text ?? "")?.[1] ?? null;
const steps = (trace) => (trace?.steps ?? []).map((s) => `${s.service}: ${s.label}`);

async function main() {
  console.log(`Chapter 3 checks against ${BASE}${LOCAL ? " (local, full run)" : " (deployed, changes nothing)"}\n`);
  const guest = client();

  check((await guest.api("POST", "/api/me/email", { email: "x@example.com", turnstile: DUMMY })).status === 401, "adding an address needs a session");
  const badLink = await guest.api("POST", "/api/email/confirm", { token: "A".repeat(43) });
  check(badLink.status === 404, "an unknown confirmation link is refused", badLink.json?.error);
  const stop = await guest.api("POST", "/api/email/unsubscribe?token=" + "A".repeat(43));
  check(stop.status === 200, "an unknown unsubscribe link changes nothing and says so", steps(stop.json?.trace).at(-1));
  const noReplay = await guest.api("GET", "/api/matches/AAAAAA/replay");
  check(noReplay.status === 404, "a match without a replay has none", noReplay.json?.error);
  const limited = await guest.api("DELETE", "/api/me");
  check(steps(limited.json?.trace).some((s) => s.startsWith("Rate limit:")) || limited.status === 401, "changes pass the rate limit first", limited.status);

  if (!LOCAL) return;

  // --- Two players with confirmed addresses. ---
  const suffix = Math.random().toString(36).slice(2, 7);
  const [nova, kite] = [client(), client()];
  const addr = { nova: `nova.${suffix}@example.test`, kite: `kite.${suffix}@example.test` };
  for (const [who, c] of [["nova", nova], ["kite", kite]]) {
    await c.api("POST", "/api/players", { callsign: `${who} ${suffix}`, turnstile: DUMMY });
    const added = await c.api("POST", "/api/me/email", { email: addr[who].toUpperCase(), turnstile: DUMMY });
    check(added.status === 200 && added.json.email.address === addr[who] && !added.json.email.confirmed, `${who}'s address is saved, lower-cased and unconfirmed`);
    check(steps(added.json?.trace).some((s) => s.startsWith("Queues:")), `${who}'s confirmation email went on the queue`);
  }
  const again = await nova.api("POST", "/api/me/email", { email: addr.nova, turnstile: DUMMY });
  check(again.status === 429, "a second confirmation email within 10 minutes is refused", again.json?.error);

  // The link needs no session: its token is the proof. So it doesn't matter who opens which.
  const links = [await waitForEmail((t) => t.includes("/email/confirm?token=")), await waitForEmail((t) => t.includes("/email/confirm?token="))].map(
    (t) => link(t, "/email/confirm"),
  );
  check(links.every(Boolean), "both confirmation emails arrived");
  const confirms = await Promise.all(links.map((token) => guest.api("POST", "/api/email/confirm", { token })));
  check(confirms.every((r) => r.status === 200), "both links confirm, with no session", confirms.map((r) => r.json?.address).join(", "));
  check((await guest.api("POST", "/api/email/confirm", { token: links[0] })).status === 404, "a confirmation link works once");
  for (const [who, c] of [["nova", nova], ["kite", kite]]) {
    check((await c.api("GET", "/api/me")).json.email?.confirmed === true, `${who}'s address is confirmed`);
  }

  // --- An online match with a one-minute deadline. ---
  const created = await nova.api("POST", "/api/matches", {
    mode: "online",
    factions: ["solar", "ultraviolet"],
    maxRounds: 2,
    commanders: {},
    creatorFaction: "solar",
    deadlineMinutes: 1,
  });
  const code = created.json?.code;
  check(created.status === 200 && created.json.view.deadline?.minutes === 1 && created.json.view.deadline.at === null, "the deadline waits for every seat", code);
  const joined = await kite.api("POST", `/api/matches/${code}/join`, { faction: "ultraviolet", commander: "" });
  const s = connect(code, created.json.token);
  const u = connect(code, joined.json.token);
  await Promise.all([s.opened, u.opened]);
  const welcome = await u.next((m) => m.type === "view" && m.reason === "welcome");
  const due = welcome.view.deadline?.at ?? 0;
  check(due > Date.now() + 30_000 && due <= Date.now() + 61_000, "taking the last seat started a one-minute clock", new Date(due).toISOString());

  // Headings are upper case in the plain-text version.
  const isRound = (n) => (t) => t.includes(`MATCH ${code}, ROUND ${n} OF 2`);
  const r1 = [await waitForEmail(isRound(1)), await waitForEmail(isRound(1))];
  check(r1.every(Boolean), "both commanders got a round 1 turn report");
  const solarReport = r1.find((t) => /^- Helios Prime: can move to/m.test(t ?? ""));
  const kiteReport = r1.find((t) => t !== solarReport);
  const novaReply = replyTo(solarReport);
  check(Boolean(novaReply) && novaReply.startsWith(`orders+${code.toLowerCase()}-`), "the report has its own reply address", novaReply);
  check(Boolean(link(kiteReport, "/email/stop")), "every report has an unsubscribe link");

  // --- Orders by email. ---
  const stranger = await deliver(addr.kite, novaReply, "Re: orders", "Corona to Kestrel");
  check(stranger.status >= 400 && /only takes orders from the commander/.test(stranger.text), "a reply from the wrong address is rejected", stranger.text.trim().slice(0, 80));
  const unknown = await deliver(addr.nova, `orders+${code.toLowerCase()}-${"a".repeat(32)}@${novaReply.split("@")[1]}`, "Re: orders", "Corona holds");
  check(unknown.status >= 400 && /no commander/.test(unknown.text), "a made-up reply address is rejected");
  const ooo = await deliver(addr.nova, novaReply, "Out of office", "Back Monday, I'm at Corona", "Auto-Submitted: auto-replied");
  check(ooo.status < 400, "an out-of-office reply is ignored, not answered");

  const bad = await deliver(addr.nova, novaReply, "Re: round 1", "Umbra Prime holds\nCorona to Kestrel");
  check(bad.status < 400, "a reply with a bad line is accepted for reading", bad.text.trim());
  const badReceipt = await waitForEmail((t) => t.includes("weren't sealed"));
  check(Boolean(badReceipt) && badReceipt.includes("Umbra Prime"), "the receipt lists the bad line, and nothing is sealed");

  const good = await deliver(addr.nova, novaReply, "Re: round 1", `Hi Kite,\n\nCorona to Kestrel\n\nOn Monday Dominion wrote:\n> ## Write your orders above this line ##\n> Helios Prime: can move to Corona`);
  check(good.status < 400, "a good reply is accepted");
  const locked = await u.next((m) => m.type === "view" && m.reason === "email");
  check(locked.view.seats.find((x) => x.faction === "solar")?.locked === true, "the other window sees Solar sealed by email");
  check(steps(locked.trace).some((x) => x.startsWith("Email Routing:")), "the trace starts at Email Routing");
  const okReceipt = await waitForEmail((t) => t.includes("Sealed your orders for round 1"));
  check(Boolean(okReceipt) && okReceipt.includes("Corona moves to Kestrel"), "the receipt says how the orders were read");

  // --- The alarm resolves the round at the deadline. ---
  console.log(`  ...  waiting about ${Math.round((due - Date.now()) / 1000)} s for the deadline`);
  const resolved = await u.next((m) => m.type === "resolved", Math.max(5000, due - Date.now() + 20_000));
  check(resolved.cause === "deadline" && resolved.view.state.round === 2, "the alarm resolved round 1 at the deadline", `cause ${resolved.cause}`);
  check(resolved.view.state.fleets.some((f) => f.id === "solar-2" && f.at === "kestrel"), "Solar's emailed move happened, Ultraviolet held");
  check(steps(resolved.trace).some((x) => x.startsWith("Alarm:")), "the trace shows the alarm");
  check(resolved.view.deadline.at >= Date.now() + 30_000, "round 2 has a new deadline");
  const r2 = [await waitForEmail(isRound(2)), await waitForEmail(isRound(2))];
  check(r2.every(Boolean), "both commanders got a round 2 turn report");

  const late = await deliver(addr.nova, novaReply, "Re: round 1", "Kestrel holds");
  check(late.status < 400, "a reply to last round's report is accepted for reading");
  check(Boolean(await waitForEmail((t) => t.includes("reply to the newest report"))), "and answered: it's too late for that round");

  // --- Finish the match, then the replay in R2. ---
  s.send({ type: "lock", submissions: { solar: [] } });
  u.send({ type: "lock", submissions: { ultraviolet: [] } });
  const done = await u.next((m) => m.type === "resolved");
  check(done.view.state.status === "finished", "the match ends at the round limit");
  const isOver = (t) => t.includes(`MATCH ${code} IS OVER`);
  const final = [await waitForEmail(isOver), await waitForEmail(isOver)];
  check(final.every(Boolean) && !final.some((t) => t.includes("Replies go to")), "both got a final report, with no reply address");
  check(done.view.replay === true, "it was archived to R2 before anyone was told it ended");
  const replay = await guest.api("GET", `/api/matches/${code}/replay`);
  check(replay.status === 200 && replay.json?.format === "dominion-of-the-edge/replay" && replay.json.rounds.length === 2, "the replay is in R2 with both rounds");
  check(!replay.text.includes(created.json.token) && !/playerId|tokens/.test(replay.text), "the replay has no tokens or player IDs");
  const etag = replay.headers.get("etag");
  const cached = await guest.api("GET", `/api/matches/${code}/replay`, undefined, { "If-None-Match": etag });
  check(cached.status === 304, "R2 answers a repeat download with 304", etag);
  s.ws.close();
  u.ws.close();

  // --- Unsubscribe, delete a player. ---
  const stopToken = link(kiteReport, "/email/stop");
  const unsub = await guest.api("POST", `/api/email/unsubscribe?token=${stopToken}`);
  check(unsub.status === 200 && (await kite.api("GET", "/api/me")).json.email === null, "the unsubscribe link removes the address");
  const gone = await nova.api("DELETE", "/api/me");
  check(gone.status === 200 && (await nova.api("GET", "/api/me")).json.player === null, "deleting a player signs them out");
  const board = await guest.api("GET", "/api/leaderboard");
  check(!JSON.stringify(board.json).includes(`nova ${suffix}`), "and takes them off the leaderboard");

  // --- Rate limit, last: it refuses changes from this machine for a minute. ---
  let first429 = 0;
  for (let i = 1; i <= 40 && !first429; i++) if ((await guest.api("DELETE", "/api/me")).status === 429) first429 = i;
  check(first429 > 0, "too many changes from one address get a 429", `after ${first429} requests`);
}

main()
  .catch((err) => {
    console.error(err);
    failures++;
  })
  .finally(() => {
    console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
    process.exit(failures ? 1 : 0);
  });
