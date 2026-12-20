# observability Specification

## Purpose

Let the owner inspect timing and model context for a past Discord turn in Cloudflare's native trace waterfall.

## Requirements

### Requirement: Historical request timeline

The owner SHALL be able to select a retained Cloudrays run in Cloudflare and inspect its waterfall from receipt to completion, including operation names, start offsets, durations, outcomes and delivery status. Each accepted command and gateway message SHALL have a distinct run identity.

#### Scenario: Follow a deferred reply
- **WHEN** the owner opens a past command that searched notes and the web
- **THEN** the timeline connects the Worker, StudyAgent, model calls, tools, outbound attempts and final Discord delivery even after the initial acknowledgement

#### Scenario: Separate overlapping messages
- **WHEN** two messages share a gateway session and one reply is suppressed after closure
- **THEN** each has a separate timeline and the suppressed reply is distinguishable from a successful delivery

#### Scenario: Retry a failed request
- **WHEN** Discord rate-limits a reply and a retry succeeds
- **THEN** the same waterfall shows both attempts with their durations and outcomes and one successful delivery

### Requirement: Model and tool content

Cloudrays SHALL capture system instructions, conversation history, prompts, model outputs, tool definitions, arguments and results in Agent traces by default, subject to provider and span limits.

#### Scenario: Inspect a grounded response
- **WHEN** the owner traces a follow-up question that retrieved a note
- **THEN** the trace includes the prior conversation, question, tool inputs, note excerpts and answer without duplicating them in Workers Logs

### Requirement: Safe collection

Cloudrays SHALL exclude service credentials, webhook tokens, signed URLs and raw exception text from application logs and traces. Collection failure SHALL preserve application behavior.

#### Scenario: Sensitive input and failed export
- **WHEN** a URL contains a Discord token or signed query, a provider echoes a prompt in an error, or trace export fails
- **THEN** neither credentials nor raw errors appear in telemetry and collection causes no extra provider attempt, lost reply or changed review state
