## ADDED Requirements

### Requirement: Portable hosted installation
After manual Zero Trust and owner-only Access setup, the public template SHALL support Deploy to Cloudflare with ACCESS_TEAM, ACCESS_AUD, OWNER_EMAIL and STUDY_ORIGIN as its only secret prompts. The owner SHALL verify the origin against Access. Neither Wrangler configuration SHALL store the origin value. Deployment SHALL apply pending D1 migrations via Wrangler before uploading the Worker.

#### Scenario: Fresh installation
- **WHEN** Cloudflare provisions an empty STUDY_DB for a protected Worker
- **THEN** deployment initializes the review schema and the signed-in owner sees an empty queue without configuring reminders

#### Scenario: Subsequent deployment
- **WHEN** Wrangler has already recorded the baseline and there are no pending migrations
- **THEN** deployment preserves publications, schedules and reviews without reapplying the baseline

#### Scenario: Incorrect origin
- **WHEN** a signed-in owner requests a site whose origin differs from STUDY_ORIGIN
- **THEN** the Worker denies the request before serving content or accessing D1

### Requirement: Private reminder configuration
An installation opting into reminders SHALL use a REMINDER_SENDER secret and reuse OWNER_EMAIL as its only destination. The public template SHALL omit the email binding and sender.

#### Scenario: Missing sender
- **WHEN** a trigger runs without the optional sender
- **THEN** the Worker skips database access and email delivery
