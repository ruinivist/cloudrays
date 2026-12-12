# Discord agent

## Purpose

Give one owner a Discord interface for model-assisted study and let them inspect the agent's activity and state.

## ADDED Requirements

### Requirement: Free deployment
cloudrays SHALL run within free service limits with a $0 budget and no payment method on file. A quota failure SHALL stop the affected operation and surface an actionable error to the owner when the reply path is available.

#### Scenario: Model quota exhausted
- **WHEN** Workers AI reports that the free allowance is exhausted
- **THEN** cloudrays reports the quota failure without routing the request to a billable service

### Requirement: Verified owner interactions
cloudrays SHALL verify Discord HTTP interaction signatures with Ed25519 before processing commands or buttons. It SHALL authorize the configured owner for application actions and acknowledge valid supported requests within Discord's interaction deadline, deferring slow responses as needed.

#### Scenario: Owner starts a turn
- **WHEN** the owner sends a signed `/study` or `/chat` interaction
- **THEN** cloudrays acknowledges it and posts the result when ready

#### Scenario: Signature is invalid
- **WHEN** the signature fails verification
- **THEN** cloudrays rejects the interaction before processing the action

#### Scenario: Another account sends a valid interaction
- **WHEN** Discord delivers a signed command, practice action, enrollment confirmation, or rating click from a user other than the owner
- **THEN** cloudrays denies the action without starting a turn or changing study state

### Requirement: Active server channel
An owner `/study` or `/chat` in a server channel SHALL select that channel and open or reuse one outbound Discord Gateway connection. cloudrays SHALL accept free text only from the owner after the active session opens and reply in that channel. Selecting another channel SHALL replace the session without opening an additional connection. cloudrays SHALL NOT start delivering replies from superseded sessions.

#### Scenario: Owner moves to another channel
- **WHEN** the owner invokes `/chat` or `/study` in another server channel
- **THEN** cloudrays listens in the new channel, ignores messages in the old channel, and does not start delivering free-text replies from the old session

#### Scenario: Unrelated Gateway traffic arrives
- **WHEN** a heartbeat, bot message, non-owner message, DM, or message outside the active server channel arrives
- **THEN** cloudrays leaves the session deadline unchanged and starts no model turn

### Requirement: Wake-on-slash session
The channel session SHALL use a soft ten-minute idle timeout, measured from opening or the last accepted owner message. An accepted message can extend the session until the expiry job closes it. `/sleep` SHALL close the session and cancel its expiry job. After closure, only `/study` or `/chat` in a server channel SHALL reopen it.

#### Scenario: Owner continues a session
- **WHEN** the owner sends text in the active server channel
- **THEN** cloudrays processes the message and moves the expiry deadline to ten minutes after receipt

#### Scenario: Owner sends a message before delayed expiry
- **WHEN** the owner sends text in the active channel after the idle deadline but the session is still open
- **THEN** cloudrays accepts the message and extends the session

#### Scenario: Session ends
- **WHEN** the expiry job runs at or after the current idle deadline, or the owner invokes `/sleep`
- **THEN** cloudrays closes the socket and leaves the daily nudge schedule available

#### Scenario: Owner sends a message after closure
- **WHEN** the owner sends ordinary text after the session has closed
- **THEN** cloudrays does not process it or reopen the session

### Requirement: Bounded model turns
An accepted prompt SHALL start a bounded turn with tools selected for that action. A tool-enabled turn SHALL support multiple model steps and stop on a reply, failure, or configured limit. While the session is idle, cloudrays SHALL wait for an event before starting a model turn.

#### Scenario: A reply needs two tools
- **WHEN** the model requests a notes search and then asks to read a match within the turn budget
- **THEN** cloudrays passes both tool results back to the model and posts its answer in Discord

#### Scenario: Turn reaches its step limit
- **WHEN** the model requests another step after reaching the turn limit
- **THEN** cloudrays stops model execution and reports the limit if it has no completed reply

### Requirement: Operational visibility
cloudrays SHALL correlate structured events for Discord, scheduled jobs, model steps, storage operations, and repo syncs. The owner's `/status` SHALL show the Gateway connection, active channel, expiry, next nudge and scheduled job, due-card count, and latest sync status for each repo. Persistent telemetry SHALL exclude secrets, raw messages, full prompts, and note content.

#### Scenario: Owner inspects an active session
- **WHEN** the owner invokes `/status` while the Gateway is connected
- **THEN** cloudrays reports the active channel and schedule state without changing the expiry deadline

#### Scenario: Owner investigates a reply
- **WHEN** a tool-enabled model turn completes or fails
- **THEN** its events share a run ID and report the model, step outcomes, tool names, note references where used, and model latency and available token counts
