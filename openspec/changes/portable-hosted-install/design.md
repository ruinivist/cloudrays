## Context

Cloudflare copies a public repository and provisions its D1 binding. The owner controls Access separately. The team slug need not match the Workers subdomain.

## Goals / Non-Goals

Use three secrets and one public origin and no default email dependencies. Preserve the signed owner check and fixed origin. Exclude automatic Access changes, deck publication and existing database upgrades.

## Decisions

- Ask the owner to enter STUDY_ORIGIN in the button form and verify it against Access. This avoids an account lookup and keeps the origin independent of request headers.
- Use Wrangler to apply pending migrations by binding before deployment. Keep local checks isolated from remote D1.
- Use a distinct REMINDER_SENDER secret so operators can stage it before dropping the plaintext variable. Require it in reminder-enabled personal configurations.

## Risks / Trade-offs

The operator must match the Worker name to the protected hostname and disable branch builds. A wrong origin blocks requests. Wrangler tracks migration names without comparing schemas. Use fresh storage and back up the database before pushing new migrations.

## Migration Plan

Use a fresh database for the button. Stage the secret on the existing Worker before deploying new code. Retain the old deployment for rollback. No data conversion is part of installation.
