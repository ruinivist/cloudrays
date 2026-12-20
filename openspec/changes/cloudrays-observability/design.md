# Design

## Context

A slash command receives an acknowledgement before the reply is ready. A Gateway message arrives on an existing socket. Both paths already assign a runId for structured logs.

## Goals / Non-Goals

Make one past turn inspectable in Cloudflare's native waterfall. Preserve existing logging and delivery behavior. Keep aggregate reporting and a separate monitoring UI out of scope.

## Decisions

### Record model and tool content in Agent traces

Use [Agents tracing](https://developers.cloudflare.com/agents/runtime/observability/tracing/) with the OTLP binding and the installed AI SDK integration. Record system instructions, history, prompts, responses, tool definitions, arguments and results, including retrieved notes. Keep raw exceptions off. Filter credentials and signed URLs before export. Link traces to runId and keep structured logs content-free.

### Verify the boundaries

    slash command -> acknowledgement -> deferred StudyAgent RPC -> Discord reply
    gateway message -> StudyAgent turn -> Discord reply

Trace each turn independently, including attempts that fail or are retried. End the turn at delivery, failure or cancellation. Test propagation across deferred work and RPC and isolation between messages on one socket.

The agent binding accepts agent spans only. Test [Workers tracing](https://developers.cloudflare.com/workers/observability/traces/spans-and-attributes/) separately with synthetic data for HTTP and RPC coverage. Discord embeds credentials in webhook paths. Redacting query strings alone leaves those credentials exposed.

## Risks / Trade-offs

The owner accepts seven-day Cloudflare retention of private study content. SDK size limits can truncate content; larger traces consume the shared free allowance faster. Check exported attributes with synthetic inputs. Keep automatic Workers tracing off and document gaps in the native timeline. Disable tracing if it disrupts delivery or exceeds the free allowance.
