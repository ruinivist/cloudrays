/*
 * Daily reminder REST tests
 *
 *   sendReminder --> scripted fetch --> inspect attempts and payloads
 *
 * Invalid DM responses, stale claims and exhausted retries must stop delivery.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { sendReminder } from "../src/reminder-dm.ts";

const owner = "123456789012345678";
const channel = { type: 1, id: "234567890123456789" };
const args = ["test-token", owner, "2026-12-13", 3];

/** Script each request and retain calls even if delivery catches a thrown error. */
function script(t, ...responses) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, options });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next instanceof Response ? next : Response.json(next);
  });
  return calls;
}

test("retries each endpoint once and reuses the mentionless daily message", async (t) => {
  const calls = script(t, new Response(null, { status: 503 }), channel, new Error("timeout"), {});
  assert.equal(await sendReminder(...args, () => true), "sent");

  const base = "https://discord.com/api/v10";
  const open = `${base}/users/@me/channels`;
  const send = `${base}/channels/${channel.id}/messages`;
  assert.deepEqual(calls.map(call => call.url), [open, open, send, send]);
  for (const { url, options } of calls) {
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "manual");
    assert.equal(options.headers.Authorization, "Bot test-token");
    assert.ok(options.signal instanceof AbortSignal);
    const body = JSON.parse(options.body);
    if (url === open) {
      assert.deepEqual(body, { recipient_id: owner });
    } else {
      assert.deepEqual(body, {
        content: "You have 3 cards due.",
        components: [{
          type: 1,
          components: [{ type: 2, style: 1, custom_id: "start_studying", label: "Start studying" }],
        }],
        allowed_mentions: { parse: [] },
        nonce: "cloudrays:2026-12-13",
        enforce_nonce: true,
      });
    }
  }
  assert.equal(calls[2].options.body, calls[3].options.body);
});

for (const stop of [0, 1, 2, 3]) {
  test(`checks freshness before request ${stop + 1}`, async (t) => {
    const calls = script(t, new Error("offline"), channel, new Response(null, {
      status: 429, headers: { "Retry-After": "0" },
    }), {});
    assert.equal(await sendReminder(...args, () => calls.length < stop), "cancelled");
    assert.equal(calls.length, stop);
  });
}

test("rejects redirects without retrying either authenticated POST", async (t) => {
  const calls = script(t, Response.redirect("https://example.invalid/", 302),
    channel, Response.redirect("https://example.invalid/", 307));
  assert.equal(await sendReminder(...args, () => true), "failed");
  assert.equal(calls.length, 1);
  assert.equal(await sendReminder(...args, () => true), "failed");
  assert.equal(calls.length, 3);
});

test("stops after a second transient failure", async (t) => {
  const calls = script(t, channel, new Response(null, {
    status: 429, headers: { "Retry-After": "0.001" },
  }), new Error("offline"), {});
  assert.equal(await sendReminder(...args, () => true), "failed");
  assert.equal(calls.length, 3);
});

test("rejects unsafe channels, permanent errors and missing or long delays", async (t) => {
  const responses = [
    { ...channel, type: 0 }, { type: 1, id: "../other" }, new Response("invalid"),
    new Response(null, { status: 403 }), new Response(null, { status: 429 }),
    new Response(null, { status: 429, headers: { "Retry-After": "1.01" } }),
  ];
  const calls = script(t, ...responses);
  for (let i = 0; i < responses.length; i++) {
    assert.equal(await sendReminder(...args, () => true), "failed");
    assert.equal(calls.length, i + 1);
  }
});
