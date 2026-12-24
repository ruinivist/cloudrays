/*
 * Access -> signed owner assertion -> shared review handler
 * Cron -> active due count -> email to the same owner
 * The static asset router doesn't forward ctx.access. Verify the assertion
 * against the team's rotating keys before serving even the first asset.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { serve, type StudyEnv } from "./study-http.ts";
import { countDue } from "./study/queue.ts";

type HostedEnv = StudyEnv & {
  ACCESS_TEAM: string;
  ACCESS_AUD: string;
  OWNER_EMAIL: string;
  STUDY_ORIGIN: string;
  REMINDER_SENDER?: string;
  EMAIL?: SendEmail;
};
let keys: ReturnType<typeof createRemoteJWKSet> | undefined;

export default {
  /** Send only the due count and the Access-protected review link. */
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

  /** Reject absent configuration, untrusted assertions and other accounts. */
  async fetch(request: Request, env: HostedEnv) {
    const token = request.headers.get("Cf-Access-Jwt-Assertion");
    const { ACCESS_TEAM, ACCESS_AUD, OWNER_EMAIL } = env;
    if (!token || !ACCESS_TEAM || !ACCESS_AUD || !OWNER_EMAIL) {
      return new Response(null, { status: 403 });
    }

    const issuer = `https://${ACCESS_TEAM}.cloudflareaccess.com`;
    keys ??= createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer));
    const verified = await jwtVerify(token, keys, {
      issuer,
      audience: ACCESS_AUD,
      algorithms: ["RS256"],
      requiredClaims: ["exp"],
    }).catch(() => null);
    if (verified?.payload.email !== OWNER_EMAIL) return new Response(null, { status: 403 });

    return serve(request, env, env.STUDY_ORIGIN);
  },
};
