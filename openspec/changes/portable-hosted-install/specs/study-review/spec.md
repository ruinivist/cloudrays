## ADDED Requirements

### Requirement: Portable hosted installation
After manual Zero Trust and owner-only Access setup, the public template SHALL support Deploy to Cloudflare with ACCESS_TEAM, ACCESS_AUD and OWNER_EMAIL as its only secret prompts. Deployment SHALL pin the production origin independently of HTTP requests and initialize only fresh D1 storage.

#### Scenario: Fresh installation
- **WHEN** Cloudflare provisions an empty STUDY_DB for a protected Worker
- **THEN** deployment initializes the review schema and the signed-in owner sees an empty queue without configuring reminders

#### Scenario: Subsequent deployment
- **WHEN** a compatible deck already exists
- **THEN** deployment preserves publications, schedules and reviews without applying migrations

#### Scenario: Unsafe setup
- **WHEN** the origin cannot be established or the selected database has an incompatible schema
- **THEN** deployment stops before modifying study data or deploying the Worker

### Requirement: Private reminder configuration
An installation opting into reminders SHALL use a REMINDER_SENDER secret and reuse OWNER_EMAIL as its only destination. The public template SHALL omit the email binding and sender.

#### Scenario: Missing sender
- **WHEN** a trigger runs without the optional sender
- **THEN** the Worker skips database access and email delivery
