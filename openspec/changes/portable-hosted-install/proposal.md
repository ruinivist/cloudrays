## Why

A new owner should be able to host an empty, protected review site without editing Wrangler files, copying another account's settings or configuring email delivery.

## What Changes

- Add the standard Deploy to Cloudflare button after manual Zero Trust and Access setup.
- Collect three authentication secrets, ask the owner to verify the public production origin against Access and initialize fresh D1 storage.
- Use an optional sender secret for reminders to the existing owner.

## Capabilities

### New Capabilities

### Modified Capabilities

- `study-review` supports a portable hosted installation and optional private sender.

## Impact

Changes affect the public template, deployment scripts, hosted cron and setup documentation. Publication stays local and existing databases retain their manual backup and migration process.
