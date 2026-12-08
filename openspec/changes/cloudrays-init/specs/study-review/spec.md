# Study review

## Purpose

Help the owner practice due cards in Discord, confirm their recall rating, and track study goals and reminders.

## ADDED Requirements

### Requirement: GitHub-derived cards
cloudrays SHALL derive study cards only from Markdown imported from the owner's allowlisted public GitHub repositories. Discord SHALL NOT provide a separate card-creation flow. Seeded cards SHALL be used only in tests.

#### Scenario: An imported note provides study material
- **WHEN** the owner writes and pushes a note that provides study material and cloudrays imports it
- **THEN** the resulting cards are available for study without a separate creation step in Discord

### Requirement: Due-card practice
`/study` SHALL select a due card when one is available or show the same card if one is already awaiting an answer in the open session. Closing the session SHALL clear the unanswered prompt without recording a rating or changing the card's due date. After the owner answers, cloudrays SHALL provide feedback and offer **Again**, **Hard**, **Good**, and **Easy** buttons.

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

### Requirement: Study goals
The owner SHALL be able to create a study goal with `/goal add`, see goals and their status with `/goal list`, and mark a goal complete with `/goal done`.

#### Scenario: Complete a listed goal
- **WHEN** the owner marks an existing active goal done
- **THEN** the goal appears as completed on the next listing

### Requirement: Daily due-card nudges
The owner SHALL be able to view and set the daily nudge time and time zone with `/schedule`. At the scheduled time, cloudrays SHALL check for due cards and send one daily Discord REST nudge if any are due, including while the Gateway session is closed.

#### Scenario: Nudge with the Gateway asleep
- **WHEN** the scheduled time arrives with cards due and the Gateway session closed
- **THEN** cloudrays sends a Discord DM with the due count and schedules the next day's check

#### Scenario: Nothing due at nudge time
- **WHEN** the scheduled time arrives with no cards due
- **THEN** cloudrays schedules the next day's check and sends no nudge
