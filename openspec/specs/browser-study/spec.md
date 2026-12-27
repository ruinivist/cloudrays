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

The left pane SHALL show All cards followed by an alphabetical, collapsible hierarchy of repository, folders and note. Each row SHALL count active cards due now in its subtree. The hierarchy SHALL use the repository and required card file path relative to `sr/`, independent of the optional source URL. Only paths with active published cards SHALL appear, including those with zero due.

#### Scenario: Same path in different repositories

- **WHEN** two repositories publish cards from the same note path and several cards share a file
- **THEN** each repository has its own note row combining all cards for that path
- **AND** All cards counts each due card once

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
