/*
 * Signed test identities -> hosted Worker -> isolated assets and D1
 * Exercise the real signature checks. Race a local rating against a hosted one.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { studyDatabase } from "../fixtures/study-db.mjs";
import hosted from "../src/hosted-study.ts";
import local from "../src/local-study.ts";

const origin = "https://cloudrays.ruinivist.workers.dev";
const issuer = "https://test.cloudflareaccess.com";
const email = "owner@example.com";
const env = { ACCESS_TEAM: "test", ACCESS_AUD: "study", OWNER_EMAIL: email };
const grade = { id: "a", version: 1, rating: "Good" };

/** Send the browser's normal headers, including an untrusted email assertion. */
function request(path, token, base = origin, overrides = {}) {
  const headers = { Host: new URL(base).host, Origin: base, "X-Study": "1",
    "Content-Type": "application/json", "Cf-Access-Authenticated-User-Email": email, ...overrides };
  if (token) headers["Cf-Access-Jwt-Assertion"] = token;
  return new Request(base + path, { headers, ...(!path.startsWith("/api/") ? {} : {
    method: "POST", body: JSON.stringify(path === "/api/rate" ? grade : { scope: "" }),
  }) });
}

test("only signed owner requests reach assets and the shared schedule", async t => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [jwk] });
  });
  const sign = claims => new SignJWT({ email, iss: issuer, aud: "study", exp: Date.now() / 1000 + 60, ...claims })
    .setProtectedHeader({ alg: "RS256" }).sign(privateKey);
  const owner = await sign({});
  const invalid = [undefined, "forged", await sign({ email: "other@example.com" }),
    await sign({ exp: 1 }), await sign({ aud: "other" }), await sign({ iss: "https://other.test" })];

  for (const path of ["/", "/study.js", "/api/queue", "/api/rate"]) {
    for (const token of invalid) {
      assert.equal((await hosted.fetch(request(path, token), env)).status, 403);
    }
    for (const headers of [{ Host: "other.test" }, { Origin: "https://other.test" }]) {
      assert.equal((await hosted.fetch(request(path, owner, origin, headers), env)).status, 403);
    }
    assert.equal((await hosted.fetch(request(path, owner), {})).status, 403);
  }

  const db = await studyDatabase(t);
  const bindings = { ...env, STUDY_DB: db, ASSETS: { fetch: () => new Response("study") } };
  const asset = await hosted.fetch(request("/", owner), bindings);
  assert.equal(await asset.text(), "study");
  assert.equal(asset.headers.get("Cache-Control"), "no-store");
  await db.prepare(`INSERT INTO cards(id, repository, slug, source, prompt, answer, due)
    VALUES ('a', 'me/deck', 'slug', 'https://github.com/me/deck/blob/main/n.md', 'Q', 'A', 0)`).run();
  const queue = await hosted.fetch(request("/api/queue", owner), bindings);
  assert.equal((await queue.json()).card.id, grade.id);

  const results = await Promise.all([
    hosted.fetch(request("/api/rate", owner), bindings),
    local.fetch(request("/api/rate", null, "http://127.0.0.1:8787"), bindings),
  ]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
  assert.equal(await db.prepare("SELECT count(*) FROM reviews").first("count(*)"), 1);
  assert.equal(await db.prepare("SELECT version FROM cards").first("version"), 2);
});
