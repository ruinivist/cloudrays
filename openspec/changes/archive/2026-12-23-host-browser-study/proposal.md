# Proposal

## Why

The owner wants to review published cards from a phone or laptop without starting a local server. Only the owner should be able to see cards or record ratings.

## What Changes

- Serve the existing review UI and both study APIs on one production Workers hostname.
- Require Cloudflare Access with an email PIN for the owner's exact address and a 30-day application session.
- Disable version URLs from the first deployment and create no branch previews or custom domains.
- Keep local review on loopback. Keep draft preview and approved publication local.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `study-review` extends browser review to the authenticated website using the same published cards, schedule and review history.

## Impact

Add a hosted Worker entry point and deployment configuration. Share browser assets and review logic with the local Worker. Enable Access for this application only. No D1 migration or changes to card publication are needed.
