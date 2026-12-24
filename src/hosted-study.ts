/*
 * Deployed Cloudflare Worker entrypoint (configured as `main` in wrangler.jsonc).
 * Handles authenticated HTTP requests (`fetch`) by verifying the Cloudflare
 * Access JWT for the owner before forwarding to `src/study-http.ts`, and sends
 * daily due-count reminder emails on the cron trigger (`scheduled`).
 *
 * Static asset routing with `run_worker_first` does not forward `ctx.access`, so
 * `fetch` verifies the signed JWT against the team's rotating JWKS before even
 * serving an asset.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { handleStudyRequest, type StudyEnv } from "./study-http.ts";
import { countDue } from "./study/queue.ts";

type HostedEnv = StudyEnv & {
  ACCESS_TEAM: string;
  ACCESS_AUD: string;
  OWNER_EMAIL: string;
  STUDY_ORIGIN: string;
  REMINDER_SENDER?: string;
  EMAIL?: SendEmail;
};
let accessJwks: ReturnType<typeof createRemoteJWKSet> | undefined;

/**
 * Defensive check returning true only for a valid Access JWT issued to `OWNER_EMAIL`.
 * Cloudflare Access already gates requests to the owner; this guards against misconfigured
 * Access policies or requests reaching the Worker without passing through Access.
 */
async function verifyAccessJwt(request: Request, env: HostedEnv) {
  // 1. Require the Access header and auth config before making any key request.
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  const { ACCESS_TEAM, ACCESS_AUD, OWNER_EMAIL } = env;
  if (!token || !ACCESS_TEAM || !ACCESS_AUD || !OWNER_EMAIL) return false;

  // 2. Verify RS256 signature, issuer, audience, and expiry against Cloudflare's rotating public keys (JWKS).
  const issuer = `https://${ACCESS_TEAM}.cloudflareaccess.com`;
  accessJwks ??= createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
  const verified = await jwtVerify(token, accessJwks, {
    issuer,
    audience: ACCESS_AUD,
    algorithms: ["RS256"],
    requiredClaims: ["exp"],
  }).catch(() => null);

  // 3. Reject valid tokens issued for any account other than the configured owner.
  return verified?.payload.email === OWNER_EMAIL;
}

export default {
  /** Run on the `wrangler.jsonc` cron trigger; skip if unconfigured or nothing is due, else email only the count and link. */
  async scheduled(event: ScheduledController, env: HostedEnv) {
    const { STUDY_ORIGIN: origin, EMAIL, REMINDER_SENDER } = env;
    if (!origin || !EMAIL || !REMINDER_SENDER) return;

    const due = await countDue(env.STUDY_DB, event.scheduledTime);
    if (!due) return;

    const summary = `${due} ${due === 1 ? "card" : "cards"} due for review`;
    await EMAIL.send({
      from: REMINDER_SENDER,
      to: env.OWNER_EMAIL,
      subject: `Cloudrays — ${summary}`,
      text: `${summary}.\n\nStart reviewing: ${origin}/`,
      html: `<p>${summary}.</p><p><a href="${origin}/">Start reviewing</a></p>`,
    });
  },

  /** Authenticate via Access JWT before delegating to `handleStudyRequest()`, else return 403. */
  async fetch(request: Request, env: HostedEnv) {
    if (!(await verifyAccessJwt(request, env))) return new Response(null, { status: 403 });
    return handleStudyRequest(request, env, env.STUDY_ORIGIN);
  },
};
