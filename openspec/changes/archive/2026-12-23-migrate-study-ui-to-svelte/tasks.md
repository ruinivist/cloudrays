# Tasks

## 1. Shared renderer and UI

- [x] 1.1 Add Svelte 5, Vite, the Svelte plugin and `@mdit/plugin-katex`. Verify a clean install with `npm ci` and build both browser entry points.
- [x] 1.2 Replace the custom rules with `markdown(text)`. Adapt renderer tests to cover all three spec scenarios and reject unsafe markup, links, image requests and trusted commands.
- [x] 1.3 Share tree and card components. Test preview navigation, hint order, answer toggling and focus reset without rating controls.
- [x] 1.4 Move review to Svelte. Exercise scope changes, keyboard grading, stale reads, duplicate submissions, sign-in expiry and uncertain saves in browser tests.

## 2. Asset delivery

- [x] 2.1 Update both Worker asset directories, local startup and the preview allowlist. Test that both views load local assets and unauthorized requests are rejected.
- [x] 2.2 Replace vendor copying in the skill build and update setup instructions. Run `npm run build:skill` and verify the packaged preview renders math offline without D1.

## 3. Integration

- [x] 3.1 Run `npm run check`, `make test` and `make build`. Confirm both Worker dry runs succeed.
- [x] 3.2 Compare the three rendering scenarios in offline preview and both Worker configurations locally using identical fixture cards.
