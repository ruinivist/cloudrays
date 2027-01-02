# study-review Specification

## Purpose

Review published cards on the owner-only website and record each confirmed rating once in D1.

## Requirements

### Requirement: Browser review

The browser SHALL be the canonical review interface. Only the hosted website SHALL accept ratings. The local CLI SHALL support offline validation, draft preview and explicit publication, with no live review command. The browser SHALL fetch batches of up to ten active due cards in scope, ordered by due time then ID, and exclude suspended cards from counts and selection. Viewing and revealing SHALL leave scheduling unchanged.

#### Scenario: Continue reviewing during a save

- **WHEN** the owner rates a revealed card with more cards buffered
- **THEN** the browser immediately shows the next unrevealed card and decrements the displayed due count while the rating saves
- **AND** a rejected or unconfirmed save is reported without blocking review or replaying the rating

#### Scenario: Refill the review buffer

- **WHEN** advancing leaves two cards after the current card
- **THEN** the browser fetches more cards in the background, excluding buffered cards and pending ratings
- **AND** a superseded response cannot change the current queue

#### Scenario: Finish the buffer

- **WHEN** the last buffered card is rated
- **THEN** the browser shows a loading state until pending ratings settle and a fresh queue read supplies more cards or confirms none are due

#### Scenario: Review a cloze

- **WHEN** the owner reveals a card with multiple blanks
- **THEN** the browser reveals all blanks together and offers one rating for the card

#### Scenario: No cards are due

- **WHEN** all cards with elapsed due times are suspended
- **THEN** the browser reports zero due and displays no prompt

#### Scenario: Switch devices

- **WHEN** the owner rates a card on the website and another signed-in tab submits the same version
- **THEN** the second tab reports an outdated review and only the first rating commits

### Requirement: Confirmed review scheduling

An authorized rating SHALL atomically advance FSRS, increment the active card's version and record one review only if the submitted version is current. Content, path, source, suspension and restoration changes SHALL invalidate previous versions without advancing FSRS.

#### Scenario: Owner confirms a review

- **WHEN** the owner selects Good on a current revealed card
- **THEN** one review commits together with the new schedule

#### Scenario: Review already rated

- **WHEN** two tabs rate the same version
- **THEN** only the first successful rating commits and the other reports an outdated review

#### Scenario: Superseded card

- **WHEN** a rating targets a suspended card or a version preceding an edit, move, suspension or restoration
- **THEN** neither a review nor a scheduling update is written

### Requirement: Owner-only website

The website SHALL serve the UI, static assets and study APIs only at the configured production origin behind Cloudflare Access. Access SHALL allow only the owner's exact email address using a one-time email PIN with a 30-day application session. The site SHALL deny requests without a verified owner identity.

#### Scenario: Study away from the local machine

- **WHEN** the owner signs in on a phone or laptop without running any local software
- **THEN** the owner can select a scope, reveal answers and rate published cards

#### Scenario: Unauthorized access

- **WHEN** a signed-out visitor, a different user or a caller with a forged identity requests any asset, queue or rating endpoint
- **THEN** the request is challenged or denied without serving application content or changing D1

#### Scenario: Session expires before a rating

- **WHEN** Access blocks a rating because the session expired
- **THEN** the browser does not report success and lets the owner sign in again and reload the queue without replaying the rating

#### Scenario: Another website attempts a review

- **WHEN** another origin attempts to read the queue or rate a card using the owner's session
- **THEN** the service rejects the request without disclosing study data or recording a rating

### Requirement: Deployment boundaries

The deployment SHALL disable version URLs from its first release and SHALL create no branch previews, pull request previews or custom domains. The offline draft preview SHALL remain loopback-only. Draft preview and publication SHALL remain local operations.

#### Scenario: Install from a fresh checkout

- **WHEN** the owner builds the skill or deploys the hosted Worker
- **THEN** both use the STUDY_DB target in the tracked wrangler.jsonc without storing Worker secret values in Git or automatically applying remote migrations

#### Scenario: Deploy a revision

- **WHEN** the first or any subsequent revision is deployed
- **THEN** only the protected production hostname serves hosted review and no preview URL is created

#### Scenario: Keep authoring private

- **WHEN** an authenticated owner requests draft preview or publication through the website
- **THEN** no draft is served and no card content is published

### Requirement: Scheduled owner email

The hosted Worker SHALL use a configurable GMT cron schedule. The tracked Wrangler configuration SHALL bind EMAIL and require the REMINDER_SENDER secret. Reminders SHALL go to OWNER_EMAIL. Each invocation SHALL read the active due count at the scheduled time without writing to D1.

#### Scenario: Cards are due

- **WHEN** at least one active card is due
- **THEN** the Worker emails only the configured owner with the count and protected review link, omitting card content

#### Scenario: Empty active queue

- **WHEN** all cards are suspended or scheduled for later
- **THEN** the Worker sends no email

### Requirement: Per-card study note persistence

The hosted study service SHALL persist one optional note per card in D1 (`cards.note`, nullable `TEXT`) independently of Git content, publication, and FSRS scheduling. `/api/queue` SHALL return `card.note`. `POST /api/note` SHALL enforce the same Access, `Origin`, `Host`, `X-Study: 1`, and JSON checks as `/api/rate`, normalize blank text to `null`, cap raw notes at `10_000` UTF-16 code units, and leave `cards.version`, `due`, `fsrs`, and `reviews` unchanged.

#### Scenario: Save and retrieve a note

- **WHEN** the authenticated owner posts `{ id, note }` for an active card
- **THEN** D1 stores the exact nonblank text, the response returns `200` with `{ saved: true, note }`, and subsequent `/api/queue` reads return that `note`
- **AND** `cards.version`, `due`, `fsrs`, and `reviews` remain unchanged

#### Scenario: Clear a note with empty text or null

- **WHEN** the owner posts `note: ""`, whitespace-only text, or `note: null` for an active card
- **THEN** D1 stores `NULL` and the response returns `200` with `{ saved: true, note: null }`

#### Scenario: Note survives publication edits and moves

- **WHEN** `flashcards sync` edits, moves, suspends, or restores a card keeping the same slug
- **THEN** the card's saved `note` in D1 is preserved untouched

#### Scenario: Reject invalid, oversized, or untrusted note writes

- **WHEN** a request lacks the required origin, `Host`, `X-Study: 1`, or JSON header
- **THEN** the service rejects it (`403` or `415`) without writing to D1
- **WHEN** JSON is malformed, `id` is missing/blank, `note` is missing or neither `string` nor `null`, or `note.length > 10_000` (before trimming)
- **THEN** the service responds with `400` without writing to D1
- **WHEN** `id` targets a missing or suspended card
- **THEN** the service responds with `409` without writing to D1
