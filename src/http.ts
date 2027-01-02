/*
 * HTTP request handler for the review website, called by `src/worker.ts`
 * after Access authentication. Serves static `ASSETS` (`dist/study`) and the four
 * JSON POST endpoints (`/api/queue`, `/api/browse`, `/api/rate`, `/api/note`) with strict
 * origin, CORS, and CSP headers. The browser prefetches cards while ratings save in the background.
 * A 409 rejects a stale version. A 503 can follow a commit, so the browser
 * reconciles with a fresh queue read without replaying the rating.
 */
import { readBrowseCards, readQueue } from "./core/queue.ts";
import { ratings, recordReview, saveCardNote } from "./core/review.ts";

export type StudyEnv = { STUDY_DB: D1Database; ASSETS: Fetcher };

/**
 * Handle `/api/*` requests (`/api/queue`, `/api/browse`, `/api/rate`, `/api/note`) with CSRF checks:
 * - `POST` + exact `Origin`: blocks cross-origin callers using your Access cookie.
 * - `X-Study: 1`: custom header forces a CORS preflight (which we never allow).
 * - `Content-Type: application/json`: blocks plain HTML `<form>` submissions.
 * Statuses: `403` Forbidden, `415` Unsupported Media Type, `400` Bad Request,
 * `409` Conflict, `200` OK.
 */
async function handleApiRequest(request: Request, path: string, db: D1Database, origin: string) {
  const { headers } = request;
  if (
    request.method !== "POST" ||
    headers.get("Origin") !== origin ||
    headers.get("X-Study") !== "1"
  ) {
    return new Response(null, { status: 403 });
  }
  if (headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return new Response(null, { status: 415 });
  }

  const body = await request.json<Record<string, unknown>>().catch(() => null);
  if (path === "/api/queue" && typeof body?.scope === "string") {
    const { exclude = [] } = body;
    // Leave room for cutoff, repository and path under D1's 100-parameter limit.
    if (
      !Array.isArray(exclude) ||
      exclude.length > 80 ||
      !exclude.every((id) => typeof id === "string" && id.trim())
    )
      return new Response(null, { status: 400 });
    return Response.json(await readQueue(db, body.scope, exclude));
  }
  if (path === "/api/browse" && typeof body?.scope === "string")
    return Response.json(await readBrowseCards(db, body.scope));
  if (path === "/api/note" && body) {
    const { id, note } = body;
    if (
      typeof id === "string" &&
      id.trim() &&
      (note === null || (typeof note === "string" && note.length <= 10_000))
    ) {
      const result = await saveCardNote(db, id, note);
      return Response.json(result, { status: result.saved ? 200 : 409 });
    }
  }
  if (path === "/api/rate" && body) {
    const { id, version } = body;
    const rating = ratings.find((value) => value === body.rating);
    if (
      typeof id === "string" &&
      id.trim() &&
      typeof version === "number" &&
      Number.isSafeInteger(version) &&
      version > 0 &&
      rating
    ) {
      const due = await recordReview(db, { id, version }, rating);
      return Response.json({ saved: due !== null }, { status: due === null ? 409 : 200 });
    }
  }
  return new Response(null, { status: 400 });
}

/**
 * Handle all HTTP requests (allowing absent `Origin` for asset `GET`s).
 * Dispatches `/api/*` to `handleApiRequest` and everything else to `ASSETS`,
 * attaches security headers (no CORS, `no-store`, `same-origin`, CSP), and
 * returns `503` (Service Unavailable) on unexpected errors.
 */
export async function handleHttpRequest(request: Request, env: StudyEnv, origin: string) {
  const url = new URL(request.url);
  const requestOrigin = request.headers.get("Origin");
  if (
    url.origin !== origin ||
    request.headers.get("Host") !== url.host ||
    (requestOrigin !== null && requestOrigin !== origin)
  ) {
    return new Response(null, { status: 403 });
  }

  try {
    const result = url.pathname.startsWith("/api/")
      ? await handleApiRequest(request, url.pathname, env.STUDY_DB, origin)
      : await env.ASSETS.fetch(request);
    const response = new Response(result.body, result);
    response.headers.delete("Access-Control-Allow-Origin");
    response.headers.set("Cache-Control", "no-store");
    response.headers.set("Cross-Origin-Resource-Policy", "same-origin");
    response.headers.set(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'",
    );
    return response;
  } catch {
    return new Response(null, { status: 503 });
  }
}
