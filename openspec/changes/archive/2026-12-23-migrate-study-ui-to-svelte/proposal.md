# Proposal

## Why

Preview and review duplicate browser controls and share a handwritten math parser. An author needs to know that a formula checked in preview will read the same way during review.

## What Changes

- Share the card display and navigation components across both views.
- Replace custom dollar parsing with a library and bundle the browser assets for offline use.
- Make the existing rendering examples explicit in the browser requirements. Preserve the current card syntax and review workflow.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `browser-study` — Specify how preview and review interpret identical Markdown containing prices, code and formulas.

## Impact

The migration affects `browser/`, frontend dependencies, asset packaging for both Workers and the flashcards skill, and browser tests. APIs, scheduling, publication and stored data stay unchanged.
