# Tasks

## 1. Read published cards

- [x] 1.1 Share the scope filter and tree in `src/core/queue.ts`, and count all active cards on each row
- [x] 1.2 Add `readBrowseCards` and `POST /api/browse` with the existing request checks
- [x] 1.3 Test scope, suspension, ordering, counts and that browsing writes nothing

## 2. Browse in the app

- [x] 2.1 Extract `Pager.svelte` and the shared shortcut check without changing offline preview
- [x] 2.2 Add the mode switch, mode-dependent tree counts and the prompt grid
- [x] 2.3 Keep source links and notes working beside an open card, including returning to an edited note
- [x] 2.4 Test hidden answers, navigation, absent ratings, note persistence and stale responses

## 3. Verify

- [x] 3.1 Check the grid and open card in a real browser at wide, medium and phone widths
- [x] 3.2 Update the READMEs and architecture guide
- [x] 3.3 Run `npm run check`, `make test`, `make build`, `npm run build:skill` and strict OpenSpec validation
