# browser-study Specification

## Purpose

Let the owner review published cards by repository, folder or note on the hosted website and self-grade against the D1 schedule.

## Requirements

### Requirement: Hosted access to study data

The study service SHALL restrict study data and ratings to the authenticated owner on the configured website, and keep remote D1 credentials outside the browser.

#### Scenario: Open hosted review

- **WHEN** the owner opens the protected website without a notes checkout
- **THEN** the app loads the published deck and schedule from D1 without exposing credentials

#### Scenario: Untrusted request

- **WHEN** another website attempts to read cards or submit a rating through the hosted service
- **THEN** the service rejects the request without disclosing content or changing D1

### Requirement: Published note hierarchy

The left pane SHALL show All cards followed by an alphabetical, collapsible hierarchy of repository, folders and note. Each row SHALL count active cards in its subtree: those due now in Review, and all of them in Browse. The hierarchy SHALL use the repository and required card file path relative to `sr/`, independent of the optional source URL. Only paths with active published cards SHALL appear, including those with zero due.

#### Scenario: Same path in different repositories

- **WHEN** two repositories publish cards from the same note path and several cards share a file
- **THEN** each repository has its own note row combining all cards for that path
- **AND** All cards counts each card once

#### Scenario: Counts follow the mode

- **WHEN** a note has three active cards and one is due
- **THEN** its row shows one in Review and three in Browse

#### Scenario: A note moves or loses its last active card

- **WHEN** the app reloads after publication moves a note or suspends its last active card
- **THEN** the old row and any empty ancestors disappear and moved cards appear under the new path

#### Scenario: Expand without changing scope

- **WHEN** the owner toggles a branch arrow
- **THEN** its children expand or collapse without changing the current review

### Requirement: Scoped review queue

The app SHALL start on All cards. Selecting a repository, folder or note SHALL restrict selection to that exact subtree and highlight the selection. The main pane SHALL show one active due card with its card path and the selected scope's due count, using earliest due time then card ID. Changing scope SHALL discard the previous reveal state without rating.

#### Scenario: Optional source note

- **WHEN** the published card has a matching note
- **THEN** a bottom-left Source note link below the controls opens the whole GitHub note in a new tab before and after reveal
- **AND** standalone cards retain their hierarchy without showing a link

#### Scenario: Narrow the queue

- **WHEN** the owner selects the folder db while an older card is due in db-tools or another repository
- **THEN** only cards beneath the selected db folder compete for the next prompt
- **AND** selecting a note further limits the queue to that note

#### Scenario: Empty scope

- **WHEN** no cards are due in the selection
- **THEN** the pane shows "All caught up" with zero due and no rating controls, even if other scopes have due cards

#### Scenario: Failed read

- **WHEN** the service cannot load the queue
- **THEN** the app shows a retryable error instead of reporting completion

### Requirement: Self-graded recall

The browser SHALL present the prompt with optional collapsed hints and Show answer, then reveal the reference answer and four ratings. It SHALL support Markdown, literal code and KaTeX, require no typed answer and make no AI requests. Viewing and revealing SHALL leave the schedule and history unchanged.

#### Scenario: Reveal a question

- **WHEN** the owner clicks Show answer or uses Space on the prompt
- **THEN** the question remains visible with its answer and Again, Hard, Good and Easy controls

#### Scenario: Reveal a cloze

- **WHEN** the owner reveals a prompt with several masked blanks
- **THEN** all blanks are restored together with one rating for the entire card

#### Scenario: Inspect memory statistics

- **WHEN** the owner reveals a card
- **THEN** a collapsed Show stats control appears below the source link when present, or below the ratings otherwise
- **AND** expanding it shows state, reviews, lapses, stability, difficulty and retrievability at queue selection without changing the schedule
- **AND** an unrated card shows New, zero counts and unavailable estimates
- **AND** the control and statistics use the same font size as the source link

#### Scenario: Premature rating

- **WHEN** a number key is pressed before reveal
- **THEN** no rating is submitted and the answer stays hidden

### Requirement: Confirmed rating and progression

After reveal the app SHALL accept Again, Hard, Good or Easy by button or keys 1 through 4 respectively. It SHALL submit the displayed card ID and version with the rating through the shared review library, prevent repeat submissions of that card while pending and advance immediately when another card is buffered.

#### Scenario: Accepted rating

- **WHEN** the owner rates a current card
- **THEN** remote D1 records one review and advances FSRS and the version atomically
- **AND** the app refreshes counts and shows the next prompt or completion in the same scope

#### Scenario: Outdated review

- **WHEN** another tab already rated the version, a second click arrives, or publication superseded the card
- **THEN** the stale attempt changes nothing and the app explains the conflict and offers to reload the selection

#### Scenario: Unconfirmed save

- **WHEN** a rating request fails or its response is lost
- **THEN** the app reports that it could not confirm the save and offers a fresh read without automatically resubmitting the rating

### Requirement: Consistent card rendering

Offline preview and hosted review SHALL interpret the same card Markdown consistently, preserving literal prices and code and distinguishing inline from display math.

#### Scenario: Optional recall aids

- **WHEN** a question includes hints and an explanation
- **THEN** hints are individually expandable before reveal and the explanation is unavailable
- **AND** reveal shows the solution above the ordered hints and explanation, all aids collapsed
- **AND** opening an aid does not record a review

#### Scenario: Emphasis

- **WHEN** the card marks a focus, key idea, scope or warning
- **THEN** each view uses blue, mint green, amber or coral respectively, with theme-appropriate contrast
- **AND** inline code stands out from plain prose with a subtle background pill
- **AND** ordinary math stands out from muted prose without requiring markup

#### Scenario: Prices beside a formula

- **WHEN** a card contains `Price $5 or $10 with $x$.`
- **THEN** each view shows both prices literally and renders only `x` as inline math

#### Scenario: Dollar signs in code

- **WHEN** a card contains the price `$5` followed by an inline code span containing `echo $HOME` and a fenced code block containing `$x$`
- **THEN** each view preserves the price and both code samples literally

#### Scenario: Display equations

- **WHEN** a card contains `$$x^2$$` on its own line and a separate multiline equation delimited by `$$` with a line starting with `+ b`
- **THEN** each view renders two display equations and keeps the plus sign inside the second equation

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

### Requirement: Note save indicator

The note header SHALL contain only `Note` and an unsaved indicator. The indicator SHALL pair an `aria-hidden="true"` star with an accessible “unsaved changes” label.

#### Scenario: Show unconfirmed edits

- **WHEN** the owner edits a note
- **THEN** the star appears and remains visible while the write is pending
- **AND** confirmation clears the star only if the current draft matches the confirmed note
- **AND** if a write may have committed without confirmation, returning to the previous text keeps the star visible until confirmed

### Requirement: Note save and flush semantics

The editor SHALL save automatically on focus loss, Escape, rating, scope switch, and tab hide or close. It SHALL leave browser shortcuts untouched and run no typing timer. Rating and scope switches SHALL proceed without waiting for note writes. Writes SHALL be serialized and coalesced per card so slow responses cannot overwrite newer edits.

#### Scenario: Leave the editor

- **WHEN** the owner moves focus outside the editor after making changes
- **THEN** the draft renders immediately and one save starts without taking focus back
- **AND** if the save fails, reopening and leaving the editor retries the draft

#### Scenario: Fire-and-forget flush on rating or scope switch

- **WHEN** the owner has unsaved edits and rates the card or switches scope
- **THEN** the dirty note flush starts immediately with `X-Study: 1` without blocking rating or navigation
- **AND** if that previous card's note save fails, the existing `#status` line notifies the owner (without altering the new card's draft or auto-reloading)

#### Scenario: Best-effort flush on tab hide or close

- **WHEN** the owner has unsaved edits and hides or closes the tab (`visibilitychange` hidden or `pagehide`)
- **THEN** at most one coalesced best-effort `fetch` with `X-Study: 1` and `keepalive: true` is sent when the serialized UTF-8 payload fits within 64 KiB

#### Scenario: Clearing a note deletes it

- **WHEN** the owner clears all text (or leaves only whitespace) and leaves the editor
- **THEN** the saved note becomes `NULL` and the rendered panel returns to the `Click to add a note…` placeholder

#### Scenario: Save error or expired session on active card

- **WHEN** saving the active card's note fails due to a network/server error or expired Access session (`401`/`403`/opaque redirect)
- **THEN** the draft and `*` indicator remain, an inline status message explains the failure (prompting sign-in without auto-reloading or auto-replaying), and exiting edit mode renders the current draft

#### Scenario: Concurrent edits and late responses

- **WHEN** the owner edits the note while a save for the same card is in flight, or a save for card A resolves after switching to card B (or `A → B → A`)
- **THEN** the older response never overwrites newer unsaved text or the active card's state

### Requirement: Browse published cards

The hosted app SHALL offer a Review and Browse switch above the scope tree and open in Review. Browse SHALL show every active card in the selected scope, whether due or not, as a grid of prompts ordered by repository, path and slug. Browsing SHALL offer no ratings and SHALL leave schedules, versions and review history unchanged.

#### Scenario: Browse when nothing is due

- **WHEN** the owner selects Browse in a scope with no due cards
- **THEN** the grid shows a prompt for each active card and the number of cards in that scope
- **AND** suspended cards are absent

#### Scenario: Keep answers hidden

- **WHEN** the grid contains question and cloze cards
- **THEN** tiles show question prompts and masked cloze blanks without answers, hints or explanations

#### Scenario: Open a card

- **WHEN** the owner selects a tile
- **THEN** the full card opens with its answer hidden, its position in the scope, and Previous, Show answer and Next controls
- **AND** its source link and personal note are available when present, and the note remains editable
- **AND** no rating or memory statistics appear, and number keys do nothing

#### Scenario: Navigate by keyboard

- **WHEN** a card is open and focus is outside a text field
- **THEN** Left and Right move between cards with the answer hidden again and Space on the prompt toggles the answer
- **AND** Escape returns to the grid with focus on the last opened tile

#### Scenario: Return to an edited note

- **WHEN** the owner edits a card's note, moves to another card and returns
- **THEN** the panel shows the latest confirmed note

#### Scenario: Change scope or mode

- **WHEN** the owner selects another scope or mode
- **THEN** the selected scope applies to both modes and any open card closes without rating
- **AND** a response from the previous scope or mode cannot replace the current view

#### Scenario: Failed read

- **WHEN** the service cannot load the cards
- **THEN** the app shows a retryable error instead of an empty grid
