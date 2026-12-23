/*
 * Access -> signed owner assertion -> shared review handler
 * The static asset router doesn't forward ctx.access. Verify the assertion
 * against the team's rotating keys before serving even the first asset.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { serve, type StudyEnv } from "./study-http.ts";

type HostedEnv = StudyEnv & { ACCESS_TEAM: string; ACCESS_AUD: string; OWNER_EMAIL: string };
let keys: ReturnType<typeof createRemoteJWKSet> | undefined;

export default {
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
      issuer, audience: ACCESS_AUD, algorithms: ["RS256"], requiredClaims: ["exp"],
    }).catch(() => null);
    if (verified?.payload.email !== OWNER_EMAIL) return new Response(null, { status: 403 });

    return serve(request, env, "https://cloudrays.ruinivist.workers.dev");
  },
};
