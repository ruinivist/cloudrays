# study-review Specification

## Purpose

Let the owner practice from notes in Discord, choose what to remember, review due cards, and schedule daily reminders.

## Requirements

### Requirement: On-demand practice from notes
When the owner asks to practice in natural language, cloudrays SHALL use AI to generate temporary questions and reference answers from relevant Markdown in the owner's imported, allowlisted GitHub notes. It SHALL identify the sources and respect the requested topic, scope, difficulty, and question style. Practice alone SHALL NOT create cards, record ratings, or change due dates.

#### Scenario: Practice a topic
- **WHEN** the owner asks for difficult questions about leader election from their Raft notes
- **THEN** cloudrays asks a question grounded in those notes and identifies its source
- **AND** after the owner answers, cloudrays gives AI feedback and offers **Remember this** and **Next question**

#### Scenario: Continue without saving
- **WHEN** the owner chooses **Next question**
- **THEN** practice continues without adding the skipped question to `/study` or counting it toward reminders

#### Scenario: End temporary practice
- **WHEN** the practice session ends
- **THEN** cloudrays discards unconfirmed questions and keeps previously enrolled cards

#### Scenario: Notes do not cover the request
- **WHEN** the imported notes do not support a question on the requested topic
- **THEN** cloudrays explains the gap without inventing a source or substituting web results

### Requirement: Owner-confirmed enrollment
Only **Remember this** and **Add all** confirmed by the owner SHALL enroll AI-generated questions for spaced repetition. Each enrolled card SHALL retain its question, reference answer, and source references. Enrollment SHALL make the card available to `/study` without recording a rating. AI output, natural-language requests, and arbitrary Discord text SHALL NOT authorize enrollment. Seeded cards SHALL be test-only.

#### Scenario: Remember one question
- **WHEN** the owner selects **Remember this** after answering a practice question
- **THEN** cloudrays enrolls only that question and confirms the addition

#### Scenario: Request a study set
- **WHEN** the owner asks to remember a topic long-term
- **THEN** cloudrays proposes a set from the notes, shows its size and sources, and offers **Add all**, **Preview**, and **Practice only** without enrolling anything

#### Scenario: Preview and confirm the proposed set
- **WHEN** the owner chooses **Preview**
- **THEN** cloudrays shows the proposed questions, reference answers, and sources without saving cards
- **AND** a subsequent **Add all** enrolls exactly the proposed set without regenerating it or duplicating already enrolled items

#### Scenario: Practice a set without enrolling it
- **WHEN** the owner chooses **Practice only**
- **THEN** cloudrays uses the set for temporary practice and saves only questions the owner later confirms individually

#### Scenario: Ignore invalid confirmation
- **WHEN** a confirmation is repeated, expired, or made by someone other than the owner
- **THEN** cloudrays leaves cards, review history, and schedules unchanged

### Requirement: Due-card practice
`/study` SHALL select a due enrolled card or show the same card if one is already awaiting an answer in the open session. Closing the session SHALL clear the unanswered prompt without recording a rating or changing the card's due date. After the owner answers, cloudrays SHALL provide feedback and offer **Again**, **Hard**, **Good**, and **Easy** buttons. AI feedback SHALL NOT select a rating or change a schedule.

#### Scenario: Owner repeats study before answering
- **WHEN** the owner invokes `/study` again in the same open session before answering
- **THEN** cloudrays shows the same card and treats the owner's next answer as an answer to that card

#### Scenario: Owner starts a new study session after closure
- **WHEN** the session closes with an unanswered card and the owner later invokes `/study`
- **THEN** cloudrays selects from the current due cards, which can include the previously unanswered card, without continuing the old prompt or changing its due date

#### Scenario: Owner answers a due card
- **WHEN** the owner answers the selected card
- **THEN** cloudrays sends feedback with all four rating buttons and leaves the schedule pending confirmation

#### Scenario: No cards are due
- **WHEN** the owner invokes `/study` and no card is due
- **THEN** cloudrays reports that there are no due cards

### Requirement: Confirmed review scheduling
An authorized rating SHALL apply one FSRS update to the card and record the review atomically. A review prompt SHALL accept only its first valid rating. cloudrays SHALL show the selected rating and next due date.

#### Scenario: Owner confirms a review
- **WHEN** the owner chooses **Good** on a pending review
- **THEN** cloudrays records the rating and resulting FSRS card state together and displays the next due date

#### Scenario: Review already rated
- **WHEN** Discord retries a rating or the owner clicks another rating for the same prompt
- **THEN** cloudrays leaves the saved review and due date unchanged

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
