# Design

## Context

The browser already reads and rates published cards over loopback using remote D1. The deployed Worker separately runs a bot, indexes private Markdown in a Durable Object and manages sessions and reminders.

## Goals / Non-Goals

Keep the current browser, authoring workflow and D1 identity intact. Defer email and browser AI. Provide no compatibility mode.

## Decisions

The owner studies exclusively in the browser. It is the canonical representation of a card. Maintaining another rendering and interaction model would duplicate work for an unused client. Git already supplies approved content through local publication. A parallel repository index adds a private data copy, credentials and invalidation work without improving review.

Use the local study config for type generation, tests and packaging. Override remote access for isolated tests. Keep the browser loopback-only. Retain version checks because two tabs or a publication can still invalidate a rating.

## Risks / Trade-offs

Removing the application ends reminders and destroys bot state. Verify application, Worker and namespace ownership before deletion. Preserve D1 independently and check its identity and counts before and after retirement. A rollback cannot recover deleted bot data.
