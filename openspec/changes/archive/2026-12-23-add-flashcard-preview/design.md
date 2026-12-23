## Context

Local review uses live D1. Authors need a separate read-only view of unsaved-to-Git work.

## Goals / Non-Goals

Render validated mirrors before pushing. Keep publication and scheduling semantics unchanged.

## Decisions

Reuse the validator, study renderer and styles. Serve allowlisted assets and parsed cards on ephemeral loopback with same-origin checks. Reload reads the checkout again. A dedicated page avoids exposing review actions or requiring a Cloudflare session. Keep Wrangler behind the sync command.

## Risks / Trade-offs

The preview is for trusted local machines. Stop the server after use. Bundling fonts adds disk use but allows offline rendering.

## Migration Plan

Rebuild the portable skill and link its executable on PATH. Replace old script invocations in guidance.
