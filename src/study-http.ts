/*
 * Browser -> host and origin checks -> assets or shared study library
 *
 * Never grant CORS access. Both API calls need a same-origin JSON POST.
 * Only a version conflict is a confirmed rejection; a storage failure
 * may have happened after commit, so the client must reload, not resubmit.
 */
import { readQueue } from "./study/queue.ts";
import { ratings, recordReview } from "./study/review.ts";

export type StudyEnv = { STUDY_DB: D1Database; ASSETS: Fetcher };

/** Reject malformed API input before touching the deck. */
async function study(request: Request, path: string, db: D1Database, origin: string) {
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
    return Response.json(await readQueue(db, body.scope));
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

/** Restrict assets and API calls to the entry point's fixed origin. */
export async function serve(request: Request, env: StudyEnv, origin: string) {
  const url = new URL(request.url);
  const from = request.headers.get("Origin");
  if (
    url.origin !== origin ||
    request.headers.get("Host") !== url.host ||
    (from !== null && from !== origin)
  ) {
    return new Response(null, { status: 403 });
  }

  try {
    const result = url.pathname.startsWith("/api/")
      ? await study(request, url.pathname, env.STUDY_DB, origin)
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
