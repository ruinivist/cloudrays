# Tasks

## 1. Native tracing

- [x] 1.1 Capture model conversations, system instructions, tool arguments and results in Agent traces. Keep Workers Logs concise.
- [x] 1.2 Verify HTTP and RPC coverage across deferred replies and Gateway turns. Keep automatic Workers tracing off and report native viewer gaps.
- [x] 1.3 Link each turn to its existing runId, retain structured logs with safe references, and trace external attempts through delivery, failure or cancellation.

## 2. Verification

- [x] 2.1 Test content capture, credential filtering, overlapping messages, suppressed replies, retries and export failures. Assert no extra calls, lost replies or review changes.
- [x] 2.2 Run type checks, tests and a deployment dry run. Open a retained slash command and Gateway message in Cloudflare and verify each waterfall end to end. Document inspection, free-tier limits and rollback.
