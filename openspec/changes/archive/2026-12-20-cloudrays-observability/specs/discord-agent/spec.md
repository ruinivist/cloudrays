# Spec Delta

## MODIFIED Requirements

### Requirement: Operational visibility
cloudrays SHALL correlate structured events for Discord, scheduled jobs, model steps, storage operations, and repo syncs. The owner's `/status` SHALL show the DM Gateway connection, expiry, next nudge and scheduled job, due-card count, and latest sync status for each repo. Agent traces SHALL capture model and tool content. Workers Logs SHALL exclude raw messages, prompts and note content. Both SHALL exclude credentials and signed URLs.

#### Scenario: Owner inspects an active session
- **WHEN** the owner invokes `/status` while the Gateway is connected
- **THEN** cloudrays reports the DM session and schedule state with the refreshed idle deadline

#### Scenario: Owner investigates a reply
- **WHEN** a tool-enabled model turn completes or fails
- **THEN** its events share a run ID and report the model, step outcomes, tool names, note references where used, and model latency and available token counts
