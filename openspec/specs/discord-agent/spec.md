# discord-agent Specification

## Purpose

Give one owner a Discord interface for model-assisted study and let them inspect the agent's activity and state.

## Requirements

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

### Requirement: Private bot DM only
cloudrays SHALL register global commands for User Install and BOT_DM only. It SHALL accept actions only in the configured owner's one-to-one DM with the bot. It SHALL use only the DIRECT_MESSAGES Gateway intent, accept owner text only in the open DM session, and suppress unsent replies after closure.

#### Scenario: Wrong interaction context
- **WHEN** a command or button arrives from a server, group, unrelated DM or unverified context
- **THEN** cloudrays rejects it before accessing the agent or starting work

#### Scenario: Unrelated Gateway traffic arrives
- **WHEN** a heartbeat, bot message, non-owner message or message outside the owner's active DM arrives
- **THEN** cloudrays leaves the session deadline unchanged and starts no model turn

### Requirement: Wake on explicit owner action
Every accepted owner slash command except `/sleep` SHALL open or reuse the single DM Gateway connection. **Start studying** SHALL do the same; other buttons SHALL NOT wake or refresh chat. The soft ten-minute idle timeout SHALL restart on each wake action and each accepted owner text. `/sleep` SHALL close the session and cancel its expiry job without first opening it.

#### Scenario: Owner runs a management command
- **WHEN** the owner runs `/status`, any `/repo` subcommand or any `/schedule` subcommand
- **THEN** cloudrays opens or refreshes chat without starting a model turn or clearing pending questions
- **AND** if chat cannot start, cloudrays still runs the command and reports the wake failure

#### Scenario: Owner continues a session
- **WHEN** the owner sends text in the active DM
- **THEN** cloudrays processes the message and moves the expiry deadline to ten minutes after receipt

#### Scenario: Owner sends a message before delayed expiry
- **WHEN** the owner sends text after the idle deadline but the DM session is still open
- **THEN** cloudrays accepts the message and extends the session

#### Scenario: Session ends
- **WHEN** the expiry job runs at or after the current idle deadline, or the owner invokes `/sleep`
- **THEN** cloudrays closes the socket and leaves the daily nudge schedule available

#### Scenario: Owner sends a message after closure
- **WHEN** the owner sends ordinary text after the session has closed
- **THEN** cloudrays does not process it or reopen the session

### Requirement: Continuous conversation in an open session
Each ordinary DM chat turn and `/chat` prompt SHALL receive the full conversation from the start of the open session, in order, without trimming older turns, summarizing or compacting. Include accepted owner text and delivered conversational replies, including visible study questions and feedback. Exclude unconfirmed deliveries, hidden answers, internal tool exchanges and management output. Conversation history SHALL NOT supply outbound search terms or new fetch destinations.

#### Scenario: Owner follows up during the same session
- **WHEN** the owner asks about an earlier exchange after more messages, a slash command, a deadline refresh or a Gateway reconnect
- **THEN** the model still receives that exchange with the original speaker roles

#### Scenario: Session closes and reopens
- **WHEN** `/sleep`, idle expiry or another session closure ends the conversation and the owner wakes chat again
- **THEN** the new conversation has no previous messages, including late completions from the closed session

#### Scenario: The conversation exceeds the model context
- **WHEN** Workers AI rejects the full conversation for exceeding the context window
- **THEN** cloudrays tells the owner to use `/sleep` and start a new session rather than silently removing messages

### Requirement: Bounded model turns
An accepted prompt SHALL start a bounded turn with tools selected for that action. A tool-enabled turn SHALL support multiple model steps and stop on a reply, failure, or configured limit. While the session is idle, cloudrays SHALL wait for an event before starting a model turn.

#### Scenario: A reply needs two tools
- **WHEN** the model requests a notes search and then asks to read a match within the turn budget
- **THEN** cloudrays passes both tool results back to the model and posts its answer in Discord

#### Scenario: Turn reaches its step limit
- **WHEN** the model requests another step after reaching the turn limit
- **THEN** cloudrays stops model execution and reports the limit if it has no completed reply

### Requirement: Operational visibility
cloudrays SHALL correlate structured events for Discord, scheduled jobs, model steps, storage operations, and repo syncs. The owner's `/status` SHALL show the DM Gateway connection, expiry, next nudge and scheduled job, due-card count, and latest sync status for each repo. Agent traces SHALL capture model and tool content. Workers Logs SHALL exclude raw messages, prompts and note content. Both SHALL exclude credentials and signed URLs.

#### Scenario: Owner inspects an active session
- **WHEN** the owner invokes `/status` while the Gateway is connected
- **THEN** cloudrays reports the DM session and schedule state with the refreshed idle deadline

#### Scenario: Owner investigates a reply
- **WHEN** a tool-enabled model turn completes or fails
- **THEN** its events share a run ID and report the model, step outcomes, tool names, note references where used, and model latency and available token counts
