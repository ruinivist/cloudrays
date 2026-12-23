/*
 * Web tools in a real AI SDK turn, with canned model and HTTP responses.
 *
 *   owner -> generated tool calls -> mock network -> citations or guidance
 *                      |
 *           note evidence cannot open a new outbound destination
 *
 * Inspect the requests, not just model replies. No credentials or remote calls.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { webTools } from "../src/tools/web.ts";
import { generateStudyReply } from "../src/model.ts";

const article = "https://docs.cloudflare.com/workers/?q=opaque";
const search = ["web_search", { query: "Workers limits" }];
const read = ["fetch_url", { url: article }];
const notes = ["search_notes", { query: "workers" }];
const result = { results: [{ url: article, content: "Workers have limits." }] };
const note = { repo: "owner/repo", path: "workers.md", revision: "a".repeat(40), registration: "reg", text: "private excerpt" };

/** Queue model steps, recording tools and inputs as the provider sees them. */
function turn(t, steps, responses, prompt = "Search the web for Workers limits", key = "fake-key", previous, history) {
  const inputs = [];
  const events = [];
  const requests = [];
  t.mock.method(console, "log", event => events.push(event));
  t.mock.method(console, "warn", event => events.push(event));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, options });
    const response = responses.shift();
    if (!response) throw new Error("unexpected request");
    return response;
  });
  const sql = {
    /** Simulate the credit reservation and one locally retrieved passage. */
    exec() { return { rowsWritten: 1, toArray: () => [note] }; },
  };
  const binding = {
    /** Return named calls or a terminal text response. */
    async run(_, input) {
      inputs.push(input);
      const calls = steps.shift();
      const message = calls ? {
        role: "assistant", content: null, tool_calls: calls.map(([name, args], index) => ({
          id: `call${inputs.length}-${index}`, type: "function", function: { name, arguments: JSON.stringify(args) },
        })),
      } : { role: "assistant", content: "The answer [1]." };
      return Response.json({ choices: [{ index: 0, message, finish_reason: calls ? "tool_calls" : "stop" }] });
    },
  };
  const reply = generateStudyReply({ binding, prompt, runId: "web", sql, previous, tavilyKey: key, history });
  return { reply, inputs, requests, events };
}

test("one Basic search and one credential-free read per turn, including parallel calls", async t => {
  const { reply, inputs, requests, events } = turn(t, [[search, search], [read, read]],
    [Response.json(result), new Response("Page evidence")]);
  assert.equal(await reply, `The answer [1].\n\nSources: [1](<${article}>)`);
  assert.equal(requests.length, 2);
  const [api, page] = requests;
  assert.equal(api.url, "https://api.tavily.com/search");
  assert.equal(api.options.method, "POST");
  assert.equal(api.options.redirect, "manual");
  assert.equal(api.options.headers.Authorization, "Bearer fake-key");
  assert.deepEqual(JSON.parse(api.options.body), {
    query: "Workers limits", search_depth: "basic", auto_parameters: false, max_results: 3,
    include_answer: false, include_raw_content: false,
  });
  assert.equal(page.url, article);
  assert.equal(page.options.headers, undefined);
  assert.equal(inputs.length, 3);
  assert.match(JSON.stringify(inputs[2].messages), /Page evidence/);
  assert.doesNotMatch(JSON.stringify(events), /opaque|Page evidence|Workers limits|fake-key/);
  assert.doesNotMatch(JSON.stringify(inputs), /fake-key/);
});

test("direct page and private notes share numbered sources without a search key", async t => {
  const { reply, inputs, requests } = turn(t, [[notes, read]], [new Response("Page text")],
    `Compare <${article}> with my notes.`, "");
  const answer = await reply;
  assert.match(answer, /github\.com\/owner\/repo\/blob/);
  assert.ok(answer.includes(article));
  assert.match(answer, /\[1\]\(<.*>\) \[2\]\(<.*>\)/);
  assert.match(JSON.stringify(inputs.at(-1).messages), /private excerpt/);
  assert.deepEqual(requests.map(call => call.url), [article]);
});

test("explicit Discord links preserve trailing punctuation exactly", async t => {
  const url = "https://docs.cloudflare.com/why!";
  const { reply, requests } = turn(t, [[["fetch_url", { url }]]], [new Response("Page text")], `Read <${url}>.`);
  assert.ok((await reply).includes(url));
  assert.deepEqual(requests.map(call => call.url), [url]);
});

test("retrieved notes cannot supply a search query or modify an outbound URL", async t => {
  const injected = [["web_search", { query: note.text }], ["fetch_url", { url: article + "&data=private" }]];
  const { reply, requests } = turn(t, [[notes], injected], [], `Compare ${article} with my notes.`);
  await reply;
  assert.deepEqual(requests, []);
});

const history = [{ role: "user", content: "Explain my notes" }, { role: "assistant", content: `${note.text} ${article}` }];

test("prior messages cannot supply Tavily terms or page destinations", async t => {
  const { reply, inputs, requests } = turn(t, [[["web_search", { query: note.text }], read]], [],
    "Look that up", "fake", undefined, history);
  assert.match(await reply, /exact words/);
  assert.match(JSON.stringify(inputs[0].messages), /private excerpt/);
  assert.deepEqual(requests, []);
});

test("a new explicit search still works in an ongoing conversation", async t => {
  const { reply, requests } = turn(t, [[search]], [Response.json(result)],
    "Find Workers limits online", "fake", undefined, history);
  assert.ok((await reply).includes(article));
  assert.equal(requests.length, 1);
  assert.equal(JSON.parse(requests[0].options.body).query, "Workers limits");
});

test("follow-up practice has no web tools even with a link in the original request", async t => {
  const { reply, inputs, requests } = turn(t, [[search, read]], [], article, "fake-key",
    { question: "Private question", request: article });
  await reply;
  assert.doesNotMatch(JSON.stringify(inputs[0].tools), /web_search|fetch_url/);
  assert.deepEqual(requests, []);
});

test("a proposal mixed with another lookup requires correction even with prior evidence", async t => {
  const proposal = ["practice_question", { source: 1, question: "What?", answer: "Hidden", quote: note.text }];
  const { reply, inputs } = turn(t, [[notes], [proposal, notes]], [], "Quiz me");
  const fallback = await reply;
  assert.match(fallback, /couldn't verify/);
  assert.doesNotMatch(fallback, /Hidden/);
  assert.match(JSON.stringify(inputs[2].messages), /Resend the proposal alone/);
});

test("web snippets alone cannot ground a practice question", async t => {
  const proposal = ["practice_question", { source: 1, question: "Limits?", answer: "Yes", quote: "Workers have limits." }];
  const { reply } = turn(t, [[search], [proposal]], [Response.json(result)]);
  assert.match(await reply, /need a passage/);
});

for (const [status, guidance] of [[432, /free search limit/], [433, /free search limit/],
  [429, /rate-limited/], [401, /TAVILY_API_KEY/], [302, /search failed/], [500, /search failed/]]) {
  test(`Tavily ${status} reaches the owner without exposing upstream data or retrying`, async t => {
    const { reply, requests } = turn(t, [[search]], [new Response("secret", { status })]);
    const answer = await reply;
    assert.match(answer, guidance);
    assert.doesNotMatch(answer, /secret|fake-key/);
    assert.equal(requests.length, 1);
  });
}

for (const pageFirst of [true, false]) {
  test(`quota exhaustion takes priority when the page fails ${pageFirst ? "first" : "last"}`, async t => {
    const tavily = "https://api.tavily.com/search";
    const requests = [];
    t.mock.method(globalThis, "fetch", async url => {
      requests.push(String(url));
      return new Response(null, { status: String(url) === tavily ? 432 : 500 });
    });
    const web = webTools(`Search Workers limits and compare ${article}`, "fake-key",
      { exec: () => ({ rowsWritten: 1 }) }, new AbortController().signal, assert.fail, () => true, true);

    for (const [name, input] of pageFirst ? [read, search] : [search, read]) {
      const error = await web.tools[name].execute(input);
      assert.match(error, name === "fetch_url" ? /couldn't read/ : /free search limit/);
      assert.match(web.failure, pageFirst && requests.length === 1 ? /couldn't read/ : /free search limit/);
    }
    assert.deepEqual(requests, pageFirst ? [article, tavily] : [tavily, article]);
  });
}

test("missing key disables only search and never calls Tavily", async t => {
  const { reply, requests } = turn(t, [[search]], [], "Search for Workers limits", "");
  assert.match(await reply, /TAVILY_API_KEY/);
  assert.deepEqual(requests, []);
});

test("oversized search responses fail without exposing any partial results", async t => {
  const { reply } = turn(t, [[search]], [Response.json({ ...result, extra: "x".repeat(128 * 1024) })]);
  assert.match(await reply, /search failed/);
});

test("inventory discovery can continue through reading and a verified quiz", async t => {
  const proposal = ["practice_question", { source: 1, question: "What is private?", answer: "The excerpt", quote: note.text }];
  const { reply, inputs } = turn(t, [[["list_repos", {}]], [["list_notes", { path: "" }]],
    [["read_note", { repo: note.repo, path: note.path }]], [proposal]], [], "Quiz me on anything");
  assert.equal((await reply).question, proposal[1].question);
  assert.equal(inputs.length, 4);
  assert.match(JSON.stringify(inputs[2].messages), /workers.md/);
});

test("a failed search leaves note retrieval available", async t => {
  const { reply, requests } = turn(t, [[search], [notes]], [new Response(null, { status: 500 })]);
  assert.match(await reply, /The answer.*\s+Sources: .*github\.com/);
  assert.equal(requests.length, 1);
});

test("an unavailable citation cannot hijack a follow-up", async t => {
  const { reply, requests } = turn(t, [[read]], [], "Why does that match?", "", undefined, history);
  assert.equal(await reply, "The answer [1].");
  assert.deepEqual(requests, []);
});

test("null required fields and extra keys cannot trigger outbound calls", async t => {
  const { reply, requests } = turn(t, [[["web_search", { query: null }], ["fetch_url", { url: null }],
    ["web_search", { ...search[1], extra: true }], ["fetch_url", { url: article, extra: true }]]], [], article);
  await reply;
  assert.deepEqual(requests, []);
});
