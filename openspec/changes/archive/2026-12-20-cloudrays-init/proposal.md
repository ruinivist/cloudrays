# cloudrays

## Why

Build a personal Discord study assistant that turns GitHub notes and spaced repetition into a daily study habit. Use the project to learn how Cloudflare Workers, Durable Objects, and model tool calls fit together on a hard $0 budget with no payment method on file.

## What Changes

- Run one TypeScript `StudyAgent` on Workers Free with SQLite-backed Durable Object storage and Workers AI.
- Support only the owner's direct conversation with the user-installed Discord bot. Offer slash commands, short-lived free-text sessions, FSRS reviews, and daily reminders with a **Start studying** button.
- Index ordinary Markdown from the owner's allowlisted public and private GitHub repositories using a read-only token and retrieve passages with FTS5. Import on registration and refresh on request. Support web lookup separately.
- Generate temporary practice questions from relevant notes on demand. Only the owner can add a question or a proposed set to spaced repetition. Importing notes never enrolls cards.
- Make Discord events, scheduled work, model steps, and repo syncs inspectable through Cloudflare observability and an owner-only `/status` command.

## Capabilities

### New Capabilities

- `discord-agent` — Owner-authorized commands and messages in the bot DM, bounded model turns, and operational visibility.
- `study-review` — AI practice, owner-confirmed enrollment, FSRS reviews, and scheduled due-card nudges.
- `github-notes` — Authenticated read-only Markdown imports, keyword retrieval, and web lookup.

### Modified Capabilities

## Impact

- Cloudflare Workers Free, Agents SDK, Workers AI, and built-in Cloudflare observability.
- Discord interactions endpoint, bot Gateway and REST API, GitHub API and archive downloads, and Tavily Free.
- SQLite in `StudyAgent` stores study and notes data. The deployment uses services with free limits and requires no payment method.
