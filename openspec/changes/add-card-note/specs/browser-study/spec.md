# Spec Delta

## ADDED Requirements

### Requirement: Per-card study note panel

The hosted study interface SHALL display a right-side `Note` panel whenever an active card is loaded (with no collapse rail) and omit it when no card is displayed (loading, missing scope, or empty queue). It SHALL render the current note draft using the same Markdown, code, and KaTeX rules as card bodies, show `Click to add a note…` when empty, and remain absent from offline draft preview.

#### Scenario: Display saved note and placeholder

- **WHEN** a due card loads with a saved Markdown note containing math or code
- **THEN** the note panel renders that Markdown immediately without requiring reveal
- **AND** when a card has no saved note, the panel displays a `Click to add a note…` placeholder

#### Scenario: Absent when no card is active

- **WHEN** the queue is loading, a scope is missing, or no cards are due
- **THEN** no note panel (`aside`) is rendered

#### Scenario: Responsive note placement

- **WHEN** the viewport is at least `64rem` wide
- **THEN** the scope tree, review card, and note panel appear side by side in three columns
- **AND** strictly between `42rem` and `64rem` the scope tree stays on the left while the note panel appears below the card without squeezing the note pane to zero height
- **AND** at `42rem` or narrower the tree, card, and note panel stack vertically with existing mobile navigation height preserved

#### Scenario: Offline preview excludes notes

- **WHEN** the owner opens the offline draft preview
- **THEN** no note panel is rendered, the two-column layout is unchanged, and no `/api/note` requests are issued

### Requirement: Click-to-edit note interaction

Clicking anywhere in the rendered note body SHALL open a labeled plain Markdown `<textarea>` focused at the end, except when clicking an `a[href]` link or completing a non-collapsed text selection. Pressing `Enter` on the focused body SHALL enter edit mode without hijacking links. `Escape` or moving focus outside the note panel SHALL exit back to rendered view. Global `1`–`4` rating shortcuts SHALL be ignored while focus is inside the `<textarea>`.

#### Scenario: Click body vs link vs text selection

- **WHEN** the owner clicks ordinary prose or empty space in the note body
- **THEN** the panel switches to edit mode with the `<textarea>` focused at the end of the text
- **AND** clicking a rendered link opens the link without entering edit mode
- **AND** drag-selecting text inside the note body does not enter edit mode

#### Scenario: Typing digits does not rate the card

- **WHEN** the card is revealed and the owner types `1`, `2`, `3`, or `4` inside the note `<textarea>`
- **THEN** the digits are inserted into the note and no rating is submitted

#### Scenario: Keyboard enter and escape

- **WHEN** the owner focuses the rendered note body and presses `Enter`
- **THEN** the panel enters edit mode
- **AND** pressing `Escape` inside the `<textarea>` exits back to rendered view, restores focus to the rendered body, and flushes dirty edits once

### Requirement: Note header controls

The note header SHALL show `Note` (with `aria-hidden="true"` `*` and an accessible `"unsaved changes"` label when dirty) and a right-aligned `Save` button with a shortcut tooltip (`Save (Ctrl+S)` or `Save (⌘S)` on macOS). The button label SHALL remain `Save` in all states. `Save` SHALL be disabled when clean (`cursor: default`) or in flight (`cursor: wait`), and enabled when dirty or after a failed save.

#### Scenario: Clean, dirty, and saving header states

- **WHEN** the draft matches the last saved note
- **THEN** no `*` indicator is shown and `Save` is disabled with default cursor
- **WHEN** the owner edits the text so the draft differs from the last saved note
- **THEN** `Note` displays `*` (with `"unsaved changes"` announced for screen readers) and `Save` stays steadily enabled
- **WHEN** a save request is in flight
- **THEN** `Save` remains labeled `Save`, is disabled with wait cursor, and avoids width jitter

### Requirement: Note save and flush semantics

No typing debounce timer SHALL run. `Save` and `Ctrl+S`/`Cmd+S` (ignoring `isComposing`/`repeat`) SHALL save without exiting edit mode. Dirty edits SHALL auto-flush on panel exit, `Escape`, rating, scope switch, and tab hide/close. Transition flushes (`rate`/scope switch) SHALL be fire-and-forget. Writes SHALL be serialized/coalesced per card, and slow responses SHALL NOT overwrite newer edits on the same card or another card.

#### Scenario: Save with button or Ctrl/Cmd+S while editing

- **WHEN** the owner clicks `Save` or presses `Ctrl+S` / `Cmd+S` inside the `<textarea>`
- **THEN** the browser save dialog is suppressed, the note saves without exiting edit mode, and the `*` indicator clears once confirmed if no further edits were made

#### Scenario: Fire-and-forget flush on rating or scope switch

- **WHEN** the owner has unsaved edits and rates the card or switches scope
- **THEN** the dirty note flush starts immediately with `X-Study: 1` without blocking rating or navigation
- **AND** if that previous card's note save fails, the existing `#status` line notifies the owner (without altering the new card's draft or auto-reloading)

#### Scenario: Best-effort flush on tab hide or close

- **WHEN** the owner has unsaved edits and hides or closes the tab (`visibilitychange` hidden or `pagehide`)
- **THEN** at most one coalesced best-effort `fetch` with `X-Study: 1` and `keepalive: true` is sent when the serialized UTF-8 payload fits within 64 KiB

#### Scenario: Clearing a note deletes it

- **WHEN** the owner clears all text (or leaves only whitespace) and saves
- **THEN** the saved note becomes `NULL` and the rendered panel returns to the `Click to add a note…` placeholder

#### Scenario: Save error or expired session on active card

- **WHEN** saving the active card's note fails due to a network/server error or expired Access session (`401`/`403`/opaque redirect)
- **THEN** the draft and `*` indicator remain, `Save` stays enabled to retry, an inline status message explains the failure (prompting sign-in without auto-reloading or auto-replaying), and exiting edit mode renders the current draft

#### Scenario: Concurrent edits and late responses

- **WHEN** the owner edits the note while a save for the same card is in flight, or a save for card A resolves after switching to card B (or `A → B → A`)
- **THEN** the older response never overwrites newer unsaved text or the active card's state
