# Proposal

## Why

A single Discord message can trigger several model calls, searches and retries. The owner needs to see where a turn spent time and what information shaped the answer.

## What Changes

- Let the owner select a past Discord turn in Cloudflare and inspect a waterfall of model calls, tools, external requests and delivery.
- Capture model conversations, instructions, tool inputs and results (including study excerpts) in Agent traces. Keep Workers Logs concise and exclude credentials from both.

## Capabilities

### New Capabilities

- `observability` covers historical turn timelines and safe trace collection.

### Modified Capabilities

- `discord-agent` allows full model and tool content in Agent traces while keeping it out of structured logs.

## Impact

Use the installed Agents SDK and Cloudflare's free tier. Changes affect Worker configuration, StudyAgent, provider calls and tests. Defer dashboards, saved-query automation, quota accounting, alerts and transcript replay.
