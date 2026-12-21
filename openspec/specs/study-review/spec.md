# study-review Specification

## Purpose

Let the owner practice from notes in Discord, choose what to remember, review due cards, and schedule daily reminders.

## Requirements

### Requirement: On-demand practice from notes
cloudrays SHALL generate temporary AI practice from relevant imported, allowlisted notes, cite sources, respect topic, scope, difficulty and style, and provide feedback. Practice SHALL NOT offer enrollment, save cards, record ratings or change schedules.

#### Scenario: Practice a topic
- **WHEN** the owner answers a difficult practice question about Raft leader election
- **THEN** the bot gives feedback and offers another temporary question without any save controls
- **AND** ending the session discards temporary questions

#### Scenario: Notes do not cover the request
- **WHEN** the notes lack the requested material
- **THEN** the bot explains the gap without inventing sources or substituting web results

#### Scenario: Continue without saving
- **WHEN** the owner chooses Next question
- **THEN** practice continues without changing due cards or reminders

#### Scenario: End temporary practice
- **WHEN** a practice session ends
- **THEN** temporary questions are discarded and mirror cards remain unchanged

#### Scenario: Request enrollment
- **WHEN** the owner asks to remember a topic or clicks an old enrollment control
- **THEN** the bot leaves D1 unchanged and neither invokes nor recommends an authoring workflow

### Requirement: Due-card practice
`/study` SHALL repeat the current unanswered prompt while active and current, otherwise select an active due card or report none due. Closing the session SHALL clear unanswered prompts. Suspended cards SHALL be excluded from study, status and daily reminder counts. Prompt delivery, hints and AI feedback SHALL NOT change scheduling.

#### Scenario: Owner repeats study before answering
- **WHEN** the owner repeats `/study` with an unanswered current card
- **THEN** the same question is presented and the next ordinary answer applies to it

#### Scenario: Owner answers a due card
- **WHEN** the owner submits an answer to a current card
- **THEN** feedback offers Again, Hard, Good and Easy with scheduling deferred until the owner rates

#### Scenario: Request hints
- **WHEN** the owner requests successive hints on a Q&A card
- **THEN** each request reveals only the next hint in order without revealing the reference answer or grading the request
- **AND** repeating study retains the same current question and hint progress

#### Scenario: Answer a cloze
- **WHEN** the owner answers a prompt containing multiple masked blanks
- **THEN** cloudrays gives feedback against the full answer and offers one set of Again, Hard, Good and Easy controls for the whole card

#### Scenario: Owner starts a new study session after closure
- **WHEN** the session closes or another client advances the pending version
- **THEN** the next study request selects afresh without recording a rating for the discarded prompt

#### Scenario: No cards are due
- **WHEN** all cards with elapsed due times are suspended
- **THEN** study reports none due, status counts zero and no reminder is sent

### Requirement: Confirmed review scheduling
An authorized rating SHALL atomically advance FSRS, increment the active card's version and record one review only if the submitted version is current. Content, source, suspension and restoration changes SHALL invalidate previous versions without advancing FSRS. Clients SHALL share state without persisted Discord controls.

#### Scenario: Owner confirms a review
- **WHEN** the owner selects Good on a current answered card
- **THEN** the bot displays the accepted rating and next due date with exactly one corresponding review

#### Scenario: Review already rated
- **WHEN** Discord retries a click or two clients rate the same version
- **THEN** only the first successful rating commits and the other attempt reports an outdated review without changing state

#### Scenario: Superseded card
- **WHEN** a rating targets a suspended card or a version preceding an edit, move, suspension or restoration
- **THEN** neither a review nor a scheduling update is written

### Requirement: Daily due-card nudges
Daily reminders SHALL be off by default. The owner SHALL be able to view the schedule with `/schedule show`, enable or change reminders with `/schedule set` by specifying a local time and time zone, and disable them with `/schedule off`. While enabled, cloudrays SHALL check for due cards at the scheduled time and send one daily Discord REST nudge if any are due, including while the Gateway session is closed.

#### Scenario: Reminders are off
- **WHEN** the owner has never enabled reminders or has run `/schedule off`
- **THEN** cloudrays reports reminders as off, schedules no daily check, and sends no reminder even if cards are due
- **AND** `/schedule off` wakes or refreshes chat like other slash commands without changing cards or review schedules

#### Scenario: Nudge with the Gateway asleep
- **WHEN** the scheduled time arrives with cards due and the Gateway session closed
- **THEN** cloudrays sends a DM with the due count and a **Start studying** button and schedules the next day's check without waking chat

#### Scenario: Owner starts studying from a reminder
- **WHEN** the owner clicks **Start studying** in the bot DM
- **THEN** cloudrays SHALL run the same flow as `/study`, opening or reusing chat and showing the pending question, a currently due card or the no-cards-due result without rating a card

#### Scenario: Nothing due at nudge time
- **WHEN** the scheduled time arrives with no cards due
- **THEN** cloudrays schedules the next day's check and sends no nudge

### Requirement: Consistent study behavior across clients
All study clients SHALL use one shared study library for active due counts, card selection, cloze masking and reveal, ordered hints, scheduling and versioned review writes. The library SHALL return structured results independent of presentation. Clients SHALL keep interaction state local and share one remote D1 schedule.

#### Scenario: Equivalent selection
- **WHEN** two clients request a fresh card at the same time against identical state
- **THEN** both select the earliest active due card with ID as the tie-breaker, including newly published cards once due
- **AND** both receive the same masked prompt, source and version

#### Scenario: Shared review result
- **WHEN** one client rates a card while another holds its previous version
- **THEN** the next fresh selection uses the updated schedule and the stale client cannot record a second review
