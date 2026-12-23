# Tasks

## 1. Browser-only study

- [x] 1.1 Switch packaging, types and isolated D1 tests to the local config. Verify the skill bundle and dry build.
- [x] 1.2 Remove bot modules, dependencies, fixtures and tests. Verify browser queue, publication and duplicate-rating behavior with the retained suite.
- [x] 1.3 Document the decision and update setup, skill and browser requirements. Validate both changes and current specs strictly.

## 2. Retirement

- [x] 2.1 Verify live identities and D1 counts, retire the bot Worker and Durable Object, and confirm D1 remains independently accessible with unchanged counts.
- [x] 2.2 Remove local bot credentials and unregister commands. Discord returned an empty command list. The owner took responsibility for deleting the application in the Developer Portal. Final deletion is unverified.
