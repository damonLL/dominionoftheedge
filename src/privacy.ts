// The privacy note, shown from the footer, the account dialog and /privacy, and
// linked from every email the game sends.
//
// If you deploy your own copy, you're the one running it: read this through and
// change anything that's different about yours.

import { AUTHOR, REPO_URL } from "./about";

export interface PrivacySection {
  title: string;
  paragraphs?: string[];
  items?: string[];
}

export const PRIVACY_UPDATED = "December 2026";

export function privacyIntro(host: string): string {
  return `This copy of Dominion of the Edge, at ${host}, is a personal, non-commercial project run by ${AUTHOR}. The game records order statistics on the server. It has no tracking scripts and sells no data.`;
}

export const PRIVACY_SECTIONS: PrivacySection[] = [
  {
    title: "If you play as a guest",
    items: [
      "Starting a match sets a random guest cookie for one day. The game uses a hash of it to count waiting lobbies and share model turns fairly. It doesn't need an email address or a browser fingerprint.",
      "Your browser keeps your display settings and the seat tokens that reconnect you to your matches, in local storage on your device.",
      "Each match stores commander names and orders. New lobbies expire after seven days. New unfinished games without a round deadline expire after 30 days of inactivity. The match clears its board and keeps the code reserved. AI journals are separate.",
    ],
  },
  {
    title: "Fair use and controls",
    paragraphs: [
      "The match stores a hashed creator key for its budget. D1 stores a waiting lobby reservation until it fills or expires. The next successful model reservation on a later UTC day clears older reservation keys. Aggregate usage totals remain for the private cost report.",
      "The game counts events such as busy connections and expired lobbies without sending player details to Analytics Engine. Muting hides a faction's comms messages in this tab. The messages still reach the match and appear in the Signal log.",
    ],
  },
  {
    title: "If you sign up",
    items: [
      "Your callsign and when you signed up, in the game's D1 database.",
      "A cookie that keeps you signed in for a year. The database holds only a hash of it.",
      "The result of each online match you finish while signed in: your faction, whether you won, and how many worlds you held. Results appear on the leaderboard and in the match history of the other signed-in commanders in that match.",
    ],
  },
  {
    title: "If you add an email address",
    paragraphs: [
      "The address is kept in D1 with when you confirmed it, when the last confirmation email went out, and a random code for the unsubscribe link. Other players never see it.",
      "It's used for three things only: the confirmation email, turn reports for play-by-mail matches you're in, and replies to orders you send by email. Nothing is sent until you use the link in the confirmation email.",
      "When you email orders, the game reads the email to find them and checks it came from your confirmed address. The email itself isn't kept.",
      "Cloudflare's Email Service keeps an activity log of each email the game sends and receives, with details such as the sender, the recipient and whether it was delivered, for about a month, so delivery problems can be fixed. It doesn't keep a copy of what the game's emails say: the option that would store them is turned off.",
    ],
  },
  {
    title: "AI commanders and the comms channel",
    paragraphs: [
      "Messages on a match's comms channel are stored in that match, the last 40 of them, for as long as the match exists. Every commander in the match can read them. They aren't part of the replay.",
      "In a match with AI commanders, each AI turn sends the board, the last round's results, the latest comms messages and the commander names to a Workers AI model on Cloudflare, through Cloudflare AI Gateway. The gateway counts the requests, their tokens and their cost, and is told not to log them. Cloudflare lists the model the game uses, Llama 3.3 70B, as zero data retention, and Workers AI doesn't use prompts or replies to train models.",
      "Each AI commander keeps a journal of its own plans, orders and messages for the match it plays in, in its own Durable Object, for as long as the match exists.",
    ],
  },
  {
    title: "Tournaments and order statistics",
    paragraphs: [
      "Entering a tournament makes your callsign, seed, match codes and results public. D1 keeps the draw. The Workflow uses player IDs and callsigns to reserve the seats. Deleting your player replaces your name on the draw with Former player. Matches already created and their replays keep their commander names.",
      "For every match, including guest games, the server sends resolved fleet orders and outcomes to Analytics Engine, which keeps them for three months. It also records each faction's opening with its final result. Those statistics include the map, game mode and faction, but no match codes, player IDs, callsigns, messages or email addresses.",
    ],
  },
  {
    title: "Replays",
    paragraphs: [
      "When a match ends, a replay file with the map, every round's orders and results, and each seat's commander name is stored in R2. Anyone with the match code can download it. A signed-in commander's name is their callsign unless they typed another one.",
    ],
  },
  {
    title: "Running on Cloudflare",
    items: [
      "The game runs on Cloudflare, which handles every request and so sees your IP address. Cloudflare uses it to deliver the site and protect it from abuse, including rate limits that count requests per address.",
      "Workers Logs keeps the details of each request to the game's API, including your IP address, for up to 7 days, so the operator can find and fix problems.",
      "Signing up, adding an email address and starting several matches quickly can require Turnstile. Its script loads when the game needs the check.",
    ],
  },
  {
    title: "Removing your data",
    items: [
      "Your email address: choose Account on the title screen, then Remove address, or use the link at the bottom of any email the game sends. Either one deletes it at once.",
      "Everything about you: choose Account, then Delete my player. That deletes your callsign, sessions, email address and results, and takes you off the leaderboard. Replays of matches that already ended keep the commander name that was shown in them.",
      "As a guest: clear this site's data in your browser.",
      "Anything else, such as removing a replay: open an issue on the GitHub repository, without personal details in it, and the operator will follow up.",
    ],
  },
];

export const PRIVACY_LINKS = [
  { label: "Cloudflare's privacy policy", href: "https://www.cloudflare.com/privacypolicy/" },
  { label: "Turnstile privacy addendum", href: "https://www.cloudflare.com/turnstile-privacy-policy/" },
  { label: "The game's source code", href: REPO_URL },
];
