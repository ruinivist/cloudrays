# Tasks

## 1. Hosted review

- [x] 1.1 Share the review handler while keeping separate local and hosted entry points. Test loopback restrictions and denial of wrong hosts, origins and missing, forged or unauthorized identities on assets and both APIs.
- [x] 1.2 Verify owner access and competing local and hosted ratings against isolated D1. Assert one review and one schedule update.
- [x] 1.3 Handle expired sessions in the browser. Test that recovery reloads the queue without claiming success or resending a rating.
- [x] 1.4 Add hosted Wrangler configuration and asset preparation. Verify both dry runs include browser dependencies and only the hosted target uses the production hostname with version URLs disabled.
- [x] 1.5 Document local and hosted boundaries, rollout and rollback in the project guidance and setup docs. Verify with Node 24.2+, npm ci, npm run check, make test and make build.

## 2. Protected rollout

- [x] 2.1 Verify the account, hostname and cloudrays-study binding. Enable Zero Trust and check that only the owner email passes the full-host Access policy with PIN login and a 30-day application session.
- [x] 2.2 Deploy only behind Access. Verify anonymous requests cannot retrieve the UI, assets or queue or submit ratings. Check that no preview URLs or custom domains exist for this Worker. Disable the route if protection fails.
- [x] 2.3 Verify owner sign-in, scope selection and reveal on phone and desktop with the local service stopped. Leave live ratings to the owner.

The owner confirmed the live site worked. Chromium tests used simulated responses at 390px and 1280px for scope selection, reveal and recovery after session expiry. No live ratings were submitted by the implementation tests.
