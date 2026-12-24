## Context

Cloudflare copies a public repository and provisions its D1 binding. The owner controls Access separately. The team slug need not match the Workers subdomain.

## Goals / Non-Goals

Keep three prompts and no default email dependencies. Preserve the signed owner check and fixed origin. Exclude automatic Access changes, deck publication and existing database upgrades.

## Decisions

- Read the account subdomain with the build credential and pass the full origin to Wrangler. Allow a build setting for the subdomain if lookup is unavailable. Never derive trust from request headers.
- Inspect STUDY_DB before applying the single baseline. Skip compatible installations and stop on unrelated or legacy schemas. Keep local builds offline from D1.
- Use a distinct REMINDER_SENDER secret so operators can stage it before dropping the plaintext variable. Require it in reminder-enabled personal configurations.

## Risks / Trade-offs

The operator must match the Worker name to the protected hostname and disable branch builds. Missing build credentials or subdomain should stop deployment before writes.

## Migration Plan

Use a fresh database for the button. Stage the secret on the existing Worker before deploying new code. Retain the old deployment for rollback. No data conversion is part of installation.
