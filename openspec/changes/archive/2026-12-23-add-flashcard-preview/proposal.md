## Why

Authors need to see rendered cards before committing. The existing publication diff only compares pushed content with D1.

## What Changes

- Add portable offline validation and interactive working-tree preview under one flashcards executable.
- **BREAKING** Replace the public diff and apply subcommands with read-only sync and explicit sync --apply.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `markdown-cards` covers local rendering and the sync interface.

## Impact

The skill build ships browser assets and a CLI. Publication still uses the pinned Wrangler, pushed main and existing receipts. No deployment or database changes.
