/*
 * Signed test identities -> hosted Worker -> isolated assets and D1
 * Exercise the real signature checks. Race ratings from two signed-in tabs.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { studyDatabase } from "../fixtures/study-db.mjs";
import hosted from "../src/hosted-study.ts";

const origin = "https://study.example.workers.dev";
const issuer = "https://test.cloudflareaccess.com";
const email = "owner@example.com";
const env = { STUDY_ORIGIN: origin, ACCESS_TEAM: "test", ACCESS_AUD: "study", OWNER_EMAIL: email };
const grade = { id: "a", version: 1, rating: "Good" };

/** Send the browser's normal headers, including an untrusted email assertion. */
function request(path, token, base = origin, overrides = {}) {
  const headers = {
    Host: new URL(base).host,
    Origin: base,
    "X-Study": "1",
    "Content-Type": "application/json",
    "Cf-Access-Authenticated-User-Email": email,
    ...overrides,
  };
  if (token) headers["Cf-Access-Jwt-Assertion"] = token;
  return new Request(base + path, {
    headers,
    ...(!path.startsWith("/api/")
      ? {}
      : {
          method: "POST",
          body: JSON.stringify(path === "/api/rate" ? grade : { scope: "" }),
        }),
  });
}

test("only signed owner requests reach assets and the shared schedule", async (t) => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = await exportJWK(publicKey);
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, issuer + "/cdn-cgi/access/certs");
    return Response.json({ keys: [jwk] });
  });
  const sign = (claims) =>
    new SignJWT({ email, iss: issuer, aud: "study", exp: Date.now() / 1000 + 60, ...claims })
      .setProtectedHeader({ alg: "RS256" })
      .sign(privateKey);
  const owner = await sign({});
  const invalid = [
    undefined,
    "forged",
    await sign({ email: "other@example.com" }),
    await sign({ exp: 1 }),
    await sign({ aud: "other" }),
    await sign({ iss: "https://other.test" }),
  ];

  for (const path of ["/", "/study.js", "/api/queue", "/api/rate"]) {
    for (const token of invalid) {
      assert.equal((await hosted.fetch(request(path, token), env)).status, 403);
    }
    for (const headers of [{ Host: "other.test" }, { Origin: "https://other.test" }]) {
      assert.equal((await hosted.fetch(request(path, owner, origin, headers), env)).status, 403);
    }
    assert.equal((await hosted.fetch(request(path, owner, "https://other.test"), env)).status, 403);
    assert.equal((await hosted.fetch(request(path, owner), {})).status, 403);
  }

  const db = await studyDatabase(t);
  const bindings = { ...env, STUDY_DB: db, ASSETS: { fetch: () => new Response("study") } };
  const asset = await hosted.fetch(request("/", owner), bindings);
  assert.equal(await asset.text(), "study");
  assert.equal(asset.headers.get("Cache-Control"), "no-store");
  await db
    .prepare(
      `INSERT INTO cards(id, repository, slug, path, prompt, answer, due)
    VALUES ('a', 'me/deck', 'slug', 'n.md', 'Q', 'A', 0)`,
    )
    .run();
  const queue = await hosted.fetch(request("/api/queue", owner), bindings);
  assert.equal((await queue.json()).card.id, grade.id);

  const results = await Promise.all([
    hosted.fetch(request("/api/rate", owner), bindings),
    hosted.fetch(request("/api/rate", owner), bindings),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(await db.prepare("SELECT count(*) FROM reviews").first("count(*)"), 1);
  assert.equal(await db.prepare("SELECT version FROM cards").first("version"), 2);
});

test("missing email settings skip the scheduled D1 query", async () => {
  await hosted.scheduled({ scheduledTime: 0 }, env);
  await hosted.scheduled({ scheduledTime: 0 }, { ...env, EMAIL: {} });
  await hosted.scheduled({ scheduledTime: 0 }, { ...env, REMINDER_SENDER: email });
});

test("each scheduled email counts active due cards and skips empty queues", async (t) => {
  const db = await studyDatabase(t);
  const sent = [];
  const bindings = {
    ...env,
    STUDY_DB: db,
    REMINDER_SENDER: "study@example.com",
    EMAIL: { send: async (message) => sent.push(message) },
  };
  const check = (scheduledTime) => hosted.scheduled({ scheduledTime }, bindings);
  const time = Date.parse("2026-12-23T13:30:00Z");
  const day = 86_400_000;

  await db
    .prepare(
      `INSERT INTO cards(id, repository, slug, path, prompt, answer, due, suspended)
    VALUES ('a','repo','a','note','private','answer',?,0),
           ('b','repo','b','note','private','answer',?,0),
           ('c','repo','c','note','private','answer',0,1)`,
    )
    .bind(time, time + 1)
    .run();
  await check(time - day);
  assert.equal(sent.length, 0);

  await check(time);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, email);
  assert.equal(sent[0].from, bindings.REMINDER_SENDER);
  assert.equal(sent[0].subject, "Cloudrays — 1 card due for review");
  assert.ok(sent[0].text.includes(origin));
  assert.doesNotMatch(JSON.stringify(sent), /private|answer/);

  await check(Date.parse("2026-12-23T19:30:00Z"));
  assert.equal(sent[1].subject, "Cloudrays — 2 cards due for review");
  assert.equal(await db.prepare("SELECT count(*) FROM reviews").first("count(*)"), 0);
});
