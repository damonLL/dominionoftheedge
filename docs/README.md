# Field manual

> **Unofficial.** An independent project by damonll, not affiliated with or endorsed by Cloudflare, Inc.

Dominion of the Edge teaches the Cloudflare developer platform one chapter at a time. Each chapter adds services to the same game and fixes a weakness the previous one left in on purpose. The game has the same briefings built in: open the **Manual** button during a game, or pick a chapter on the title screen.

## Chapters

| Chapter | Services | What changes in the game | Status |
|---|---|---|---|
| [0: Workers and static assets](00-workers-and-static-assets.md) | Workers, Static Assets | The full hot-seat game. One Worker serves the app and resolves each round. | Built in |
| [1: Online matches](01-online-matches.md) | Durable Objects, WebSockets | Each match lives in a Durable Object, and players join from their own devices. | Built in |
| [2: Players and data](02-players-and-data.md) | D1, Workers KV, Turnstile | Accounts, match history, a leaderboard, and maps that change without a deploy. | Built in |
| [3: Play by mail](03-play-by-mail.md) | Alarms, Email Service, Queues, R2, Rate Limiting | Games that run over days, with round deadlines, turn reports by email and replay files. | Built in |
| [4: AI commanders](04-ai-commanders.md) | Agents SDK, Workers AI, AI Gateway | AI players that read the board, talk on the comms channel and give their own orders, and stand in for absent commanders. | Built in |
| [5: Tournaments](05-tournaments.md) | Workflows, Analytics Engine, Access | Four or eight players compete for a title. Organisers open registration and the game records opening statistics. | Built in |
| [6: Defending the Edge](06-defending-the-edge.md) | Rate Limiting, Turnstile, D1, Durable Objects, Workers Logs, Analytics Engine, Access, optional WAF rules | Share AI turns, close inactive games, mute comms and check daily costs. | Playable now |

The briefing text for every chapter, including the job each service does, is in [`src/chapters.ts`](../src/chapters.ts).

Finished chapters are tagged in git, starting with `chapter-2`. `git checkout chapter-2` gives you the game as it was at the end of Chapter 2, `git checkout chapter-4` the same for Chapter 4, and `git checkout main` brings you back.

## Other guides

- [Rules](rules.md) covers how to play and how the engine resolves a round.
- [Accessibility](accessibility.md) explains the colour-blind palettes, the faction shapes and the display settings.
- [Art brief](../art/ART_BRIEF.md) has the prompts behind every painted image and the pipeline that turns them into game assets.
