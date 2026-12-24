# Source

Server-side code for the Cloudflare Worker and the shared flashcard library.

```mermaid
flowchart TB
    Browser["Browser (dist/study)"] -->|"HTTPS + Access cookie"| Worker["worker.ts (Worker entrypoint)"]
    Cron["Cron trigger"] --> Worker
    Worker -->|"authenticated HTTP"| Http["http.ts (routing + security headers)"]
    Http -->|"/*"| Assets["ASSETS (dist/study)"]
    Http -->|"/api/queue, /api/rate"| Core["core/ (parsing, publish, queue, FSRS)"]
    Worker -->|"scheduled email count"| Core
    Core --> D1[("D1 (STUDY_DB)")]
```

## Files

- **[worker.ts](worker.ts)** — Deployed Cloudflare Worker entrypoint (`main` in `wrangler.jsonc`). Verifies the Cloudflare Access JWT on HTTP requests before forwarding to `http.ts`, and sends daily due-count reminder emails on the cron trigger.
- **[http.ts](http.ts)** — HTTP router and security layer called by `worker.ts`. Validates `Host`/`Origin` and CSRF headers (`X-Study: 1`, JSON `POST`), serves static `ASSETS` (`dist/study`), dispatches `/api/queue` and `/api/rate`, strips CORS, and sets security headers.
- **[core/](core/README.md)** — Shared domain library (`markdown.ts`, `publish.ts`, `queue.ts`, `review.ts`). `markdown.ts` and `publish.ts` are also bundled into the portable `flashcards` CLI/skill (`dist/flashcards`).
