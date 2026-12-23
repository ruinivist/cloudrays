/*
 * Check page safety and extraction without keys or public requests.
 *
 *   Node -> isolated Wrangler Worker -> fake HTTP -> real HTMLRewriter
 *
 * Assert request destinations as well as results, including failed redirects.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createTestHarness, experimental_readRawConfig } from "wrangler";
import { boundedBody, publicUrl } from "../src/tools/page.ts";

const start = "https://docs.cloudflare.com/path/";
const unsafe = [
  "file:///etc/passwd", "ftp://github.com", "http://user:pass@github.com", "https://@github.com",
  "https://github.com:8080", "http://localhost", "https://x.localhost.", "https://x.internal",
  "http://x.local", "https://x.test", "https://example.org", "http://home.arpa", "http://single",
  "http://127.1", "http://0x7f000001", "http://2130706433", "http://[::1]", "http://8.8.8.8",
  "http://bad-.com", "http://a..com", "http://a_b.com", "http://github.com\\path", "http://git\nhub.com",
];

test("only public HTTP(S) DNS names and default ports survive normalization", () => {
  assert.equal(publicUrl("HTTPS://Docs.Cloudflare.com:443/path/#top"), start);
  assert.equal(publicUrl("http://github.com:80/a/../b?q=x"), "http://github.com/b?q=x");
  for (const url of unsafe) assert.equal(publicUrl(url), undefined, url);
});

test("Worker validates every GET and bounds decoded page text", { timeout: 15000 }, async t => {
  const { compatibility_date, compatibility_flags } = experimental_readRawConfig({ config: "./wrangler.jsonc" }).rawConfig;
  const config = { name: "page-test", main: "./page-worker.mjs", compatibility_date, compatibility_flags };
  const server = createTestHarness({ root: "./fixtures", workers: [{ config }] });
  t.after(() => server.close());
  await server.listen();

  /** Supply canned responses and inspect exactly which requests consumed them. */
  async function run(replies, url = start) {
    const result = await server.fetch("/", { method: "POST", body: JSON.stringify({ url, replies }) });
    return result.json();
  }

  const final = "https://github.com/page";
  const result = await run([
    { status: 301, location: "../next" },
    { status: 307, location: "//github.com/" },
    { status: 302, location: "page#section" },
    {
      type: "Text/HTML; charset=UTF-8",
      text: `<head><title>ignore</title></head><nav><b>menu</b></nav><style>css</style>
        <script>alert(1)</script><p>Hello <b>world</b>!</p><div hidden>secret</div>
        <p>A&amp;B<br>&lt;yes&gt;&nbsp;&#65;&#x1F680;</p><footer>noise</footer>`,
    },
  ]);
  assert.deepEqual(result.page, { url: final, text: "Hello world! A&B <yes> A🚀" });
  assert.deepEqual(result.calls, [start, "https://docs.cloudflare.com/next", "https://github.com/", final]
    .map(url => ({ url, method: "GET", redirect: "manual", headers: [], signal: true })));

  assert.equal((await run([{ text: "  plain\n <b>text</b> &amp; " }])).page.text, "plain <b>text</b> &amp;");
  const large = await run([{ type: "text/html", text: "a🚀🚀", repeat: 1000 }]);
  assert.equal(large.page.text, "a🚀🚀".repeat(888) + "a🚀");
  assert.equal((await run([{ text: "x", repeat: 2 ** 20 }])).page.text.length, 8000);

  for (const location of [...unsafe, "//169.254.169.254", "../a\\b"].filter(value => !value.includes("\n"))) {
    const blocked = await run([{ status: 302, location }]);
    assert.equal(blocked.calls.length, 1, location);
    assert.equal(blocked.error, "Page unavailable", location);
  }
  assert.deepEqual(await run([], unsafe[0]), { calls: [], error: "Page unavailable" });
  const loop = await run(Array(5).fill({ status: 308, location: "/" }));
  assert.equal(loop.calls.length, 4);
  assert.equal(loop.error, "Page unavailable");

  for (const reply of [
    { status: 404, text: "private" }, { status: 302 }, { type: "application/json", text: "{}" },
    {}, { text: "  " }, { text: "x", repeat: 2 ** 20 + 1 },
  ]) assert.equal((await run([reply])).error, "Page unavailable");
  assert.equal((await run([])).error, "Page unavailable");
});

test("page streams count bytes across chunks before forwarding them", async () => {
  const chunks = [Uint8Array.of(1, 2), Uint8Array.of(3, 4)];
  const body = limit => boundedBody(new Response(ReadableStream.from(chunks)), limit);
  assert.deepEqual(await Array.fromAsync(body(4)), chunks);
  const reader = body(3).getReader();
  assert.deepEqual((await reader.read()).value, chunks[0]);
  await assert.rejects(reader.read(), /Body too large/);
  assert.throws(() => boundedBody(new Response(null), 4), /Missing body/);
});
