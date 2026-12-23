# Design

## Context

The local Worker pins its host and origin to `127.0.0.1:8787`. The completed `add-local-study-ui` change describes that local service. Keep those checks intact. When syncing, apply this change after `remove-discord`, which also defines Browser review, and update the local-only purpose of study-review.

## Goals / Non-Goals

Give the owner one private website using the existing D1 binding. Leave custom domains, DNS, preview deployments, local draft tools and publication outside this change.

## Decisions

- Use Worker name `cloudrays` on the account's existing `ruinivist.workers.dev` subdomain. Set `preview_urls: false` explicitly in a separate hosted configuration and leave branch previews off.
- Keep the local entry point out of deployment. Reuse the same assets, API validation, security headers and study library. Run the hosted Worker before assets. Require the exact HTTPS host and verified Cloudflare Access owner identity before serving assets or calling D1. Deny missing identity or configuration. Never trust a client-supplied email header.
- Keep same-origin JSON POST and `X-Study` checks on both APIs. If authentication interrupts a save, use a full-page reload for sign-in and fetch fresh state. Never replay the write.
- Configure the Access application for the entire hostname with one exact email and email PIN login. Keep the address in deployment settings. Limit the 30-day session setting to this application.

## Risks / Trade-offs

Access is not yet enabled on this account. Start with routing disabled, configure Access and verify the policy before enabling study traffic. If setup requires a reachable hostname, serve only a denial response until protection is verified. Disable the hosted route before removing Access on rollback. Local review remains available.

A long session leaves an unlocked device signed in. The owner can revoke the session through Access.
