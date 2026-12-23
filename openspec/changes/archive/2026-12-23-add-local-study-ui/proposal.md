# Proposal

## Why

The owner wants to review published cards across several repositories from a local browser. A single prompt and a reveal button let them recall the answer privately and rate it without typing or waiting for AI feedback.

## What Changes

- Show a nested list of repositories, folders and notes beside one due card. Open on **All cards** and let the owner narrow the queue at any level.
- Reveal the answer on demand and accept Again, Hard, Good or Easy by mouse or keyboard.
- Save each accepted rating to the same remote D1 schedule Discord uses. Keep the browser service on loopback.
- Leave authoring, publication, reminders and Discord interactions unchanged. Omit analytics, settings and manual deck management from v1.

## Capabilities

### New Capabilities

- `browser-study` covers local access, navigation across published sources and self-graded review.

### Modified Capabilities

None. The browser uses the existing `study-review` rules for ordering and versioned writes within the selected set. Discord continues to select from all cards.

## Impact

Add a local Worker entry point, browser assets, Markdown and KaTeX rendering, and local startup instructions. Extend selection and counts in `src/study/` using existing D1 fields. No migration, public deployment or new credentials in the browser are required.
