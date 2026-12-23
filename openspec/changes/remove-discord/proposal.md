# Retire Discord

## Why

The owner reviews cards exclusively in the local browser. Keeping a bot online for an unused second review interface requires private note copies, credentials, session handling and a parallel practice workflow that contribute nothing to browser review.

## What Changes

- **BREAKING** Retire the Discord application, deployed Worker and Durable Object with all bot data. Remove commands, reminders, AI, web tools and repository imports without compatibility paths.
- Make the browser the canonical review interface. Keep local Git publication and the existing D1 schedule.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `discord-agent` retires the bot.
- `github-notes` retires imports, retrieval and web tools.
- `observability` retires agent traces.
- `study-review` retains browser self-grading and atomic scheduling.
- `markdown-cards` describes publication independently of registration.

## Impact

Local study, sync and tests use the local study configuration. Update the pending browser-study wording with its existing change. Email and browser AI are deferred.
