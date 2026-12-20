/*
 * Workers AI adapter tests
 *
 *   local binding stub --> real createAI and generateText --> reply string
 *           |
 *           +-- successful answer  -> one call, returned text
 *           +-- retrieved evidence -> tolerant quote match or correction -> question / complete set
 *           +-- note arguments -> SQL defaults or rejection before lookup
 *           +-- repeated searches  -> 32 steps, limit guidance
 *           +-- provider code 3036 -> daily allowance reset guidance
 *           +-- provider code 3040 -> temporary capacity guidance
 *
 * The tests substitute only the binding's `run` method. They still use the
 * real provider adapter to decode the result and normalize the thrown errors.
 * This matters because both failure codes can become HTTP 429 after
 * normalization. The owner must get different retry guidance for the two.
 *
 * Review the call count, the `@cf/` model assertion, and the error messages
 * together. This does not measure model quality, timing, or remote quota; it
 * checks how the application handles provider responses without credentials.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { noteTools } from "../src/tools/notes.ts";
import { generateStudyReply, practiceFeedback } from "../src/model.ts";

test("Gemma uses direct chat and enables thinking for practice feedback", async () => {
  let calls = 0;
  const binding = {
    /** Simulate a successful Workers AI response without a network call. */
    async run(model, input) {
      calls++;
      assert.equal(model, "@cf/google/gemma-4-26b-a4b-it");
      assert.equal(input.max_tokens, 8192);
      assert.equal(input.chat_template_kwargs.enable_thinking, calls === 2);
      return Response.json({
        choices: [{ index: 0, message: { role: "assistant", content: "An answer." }, finish_reason: "stop" }],
        usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 },
      });
    },
  };

  assert.equal(await generateStudyReply(binding, "A prompt", "one-call"), "An answer.");
  assert.equal(calls, 1);
  const item = { question: "Who votes?", answer: "Peers", quote: "Peers vote." };
  assert.deepEqual(await practiceFeedback(binding, item, "Peers", "feedback"), { feedback: "An answer." });
  assert.equal(calls, 2);
});

test("a model that keeps asking for tools stops at 32 calls without logging content", async (t) => {
  const events = [];
  t.mock.method(console, "log", event => events.push(event));
  t.mock.method(console, "warn", event => events.push(event));
  let calls = 0;
  let queries = 0;
  const sql = {
    /** Return one source without exposing its passage in logs. */
    exec() {
      queries++;
      return { toArray: () => [{ repo: "a/b", revision: "a".repeat(40), path: "note.md", text: "private excerpt" }] };
    },
  };
  const binding = {
    /** Ignore the final answer instruction to exercise the hard stop. */
    async run() {
      const message = { role: "assistant", content: null, tool_calls: [{
        id: `call${++calls}`, type: "function", function: { name: "search_notes", arguments: '{"query":"private keywords"}' },
      }] };
      return Response.json({ choices: [{ index: 0, message, finish_reason: "tool_calls" }] });
    },
  };

  const reply = await generateStudyReply(binding, "private prompt", "bounded", sql);
  assert.match(reply, /turn limit.*sources/i);
  assert.match(reply, /github\.com\/a\/b\/blob/);
  assert.doesNotMatch(reply, /private excerpt/);
  assert.equal(calls, 32);
  assert.equal(queries, 31);
  const steps = events.filter(event => event.event === "model.step");
  assert.deepEqual(steps.map(event => event.step), Array.from({ length: 32 }, (_, i) => i + 1));
  assert.deepEqual(steps[0].tools, ["search_notes"]);
  assert.deepEqual(steps[0].sources, [1]);
  assert.equal(events.at(-1).event, "model.limit");
  assert.equal(events.at(-1).step, 32);
  assert.ok(events.every(event => event.runId === "bounded"));
  assert.doesNotMatch(JSON.stringify(events), /private|https:|note\.md/);
});

test("context overflow asks for a fresh session without silently retrying shorter history", async () => {
  for (const error of ["3006: Request is too large", "5000: maximum context length exceeded"]) {
    let calls = 0;
    const binding = {
      /** Reject the complete request at the provider boundary. */
      async run() { calls++; throw new Error(error); },
    };
    const reply = await generateStudyReply(binding, "Follow up", "overflow", undefined, undefined, undefined,
      [{ role: "user", content: "Earlier message" }]);
    assert.match(reply, /\/sleep.*\/chat/);
    assert.equal(calls, 1);
  }
});

test("daily Workers AI quota exhaustion is distinct from temporary capacity", async () => {
  /** Create a binding stub that fails with a chosen provider error code. */
  const unavailable = (code) => ({
    /** Report the code in the format used by the Workers AI binding. */
    async run() { throw new Error(`${code}: Workers AI rejected the call`); },
  });

  const daily = await generateStudyReply(unavailable(3036), "A prompt", "daily-limit");
  const temporary = await generateStudyReply(unavailable(3040), "A prompt", "temporary-limit");
  assert.match(daily, /allowance is exhausted.*00:00 UTC/);
  assert.match(temporary, /temporarily rate-limited/);
});

const first = { question: "Who votes?", answer: "Private peers", source: 1, quote: "peers vote" };
const second = { question: "Who wins?", answer: "The leader", source: 1, quote: "leader wins" };

/** Retrieve a passage before emitting the supplied terminal call through the real adapter. */
function propose(input, name = "study_set", previous, finish = "tool_calls", text = "peers vote; leader wins") {
  let step = 0;
  const binding = {
    /** Use all 31 lookup rounds to exercise the restricted final tool list. */
    async run() {
      const final = ++step === 32;
      const message = { role: "assistant", content: null, tool_calls: [{
        id: `call${step}`, type: "function", function: {
          name: final ? name : "search_notes", arguments: JSON.stringify(final ? input : { query: "vote" }),
        },
      }] };
      return Response.json({ choices: [{ index: 0, message, finish_reason: final ? finish : "tool_calls" }] });
    },
  };
  const sql = {
    /** Only the last lookup finds evidence for the final question. */
    exec() {
      return { toArray: () => step < 31 ? [] : [{ repo: "a/b", revision: "a".repeat(40), path: "note.md",
        registration: "r", text }] };
    },
  };
  return generateStudyReply(binding, name === "study_set" ? "Remember voting long-term" : "Quiz me", "practice", sql, previous);
}

test("study sets preserve grounded items in order; practice and Next stay singular", async t => {
  const events = [];
  t.mock.method(console, "log", event => events.push(event));
  t.mock.method(console, "warn", event => events.push(event));
  const items = [first, second];
  const set = await propose({ items });
  assert.deepEqual(set, items.map(({ question, answer, quote }) => ({ question, answer, quote,
    url: `https://github.com/a/b/blob/${"a".repeat(40)}/note.md`, registration: "r", request: "Remember voting long-term" })));
  assert.deepEqual(events.at(-1).tools, ["study_set"]);
  const single = await propose(first, "practice_question");
  assert.deepEqual(single, { ...set[0], request: "Quiz me" });
  assert.equal((await propose(second, "practice_question", single)).question, second.question);
  assert.equal(typeof await propose({ items }, "study_set", single), "string");
  assert.doesNotMatch(JSON.stringify(events), /Private peers|Who votes|peers vote|Remember voting/);
});

test("one invalid item or truncated output rejects the whole study set", async t => {
  t.mock.method(console, "log", () => {});
  const third = { ...second, question: "What do peers do?", answer: "Vote", quote: first.quote };
  assert.equal((await propose({ items: [first, second, third] })).length, 3);
  for (const items of [null, [first], [first, second, third, { ...first, question: "Fourth?" }],
    [first, null], [first, { ...second, question: " WHO VOTES? " }], [first, { ...second, source: 2 }],
    [first, { ...second, quote: "invented" }], [first, { ...second, answer: " " }],
    [first, { ...second, answer: "x".repeat(801) }], [first, { ...second, url: "invented" }]]) {
    assert.match(await propose({ items }), /couldn't verify/);
  }
  const rejected = await propose({ items: [first, second] }, "study_set", undefined, "length");
  assert.match(rejected, /couldn't verify.*passage to review/);
  assert.match(rejected, /github\.com\/a\/b\/blob/);
  assert.doesNotMatch(rejected, /sync|Private peers/);
});

test("Instrumented KV accepts formatting and small wording differences but keeps the note as evidence", async t => {
  t.mock.method(console, "log", () => {});
  const text = "- `measure_put_load()` returns the average PUT requests per second over the last five minutes.";
  const item = { question: "What does measure_put_load() return?", source: 1, answer: "Average PUT rate over five minutes." };
  /** Submit the generated quote against the Markdown the model actually read. */
  const ask = quote => propose({ ...item, quote }, "practice_question", undefined, "tool_calls", text);

  for (const quote of [
    "measure_put_load() returns the average PUT requests per second over the last five minutes.",
    "MEASURE_put_LOAD()  returns\nthe average PUT requests",
    "measure_put_load() reports the average PUT requests per second over the last five minutes.",
  ]) {
    const result = await ask(quote);
    assert.equal(result.question, item.question);
    assert.equal(result.quote, text);
  }
  for (const quote of ["***", "ut", "A timer clears all stale counters after each write."]) {
    const fallback = await ask(quote);
    assert.match(fallback, /passage to review.*\[1\]/);
    assert.ok(fallback.includes(text));
    assert.doesNotMatch(fallback, /Average PUT rate over five minutes/);
  }
});

test("nullable note options use the same SQL bindings as omitted options", async () => {
  const calls = [];
  const notes = noteTools({
    /** Capture the actual filters reaching SQLite. */
    exec(...args) { calls.push(args); return { toArray: () => [] }; },
  });
  for (const [name, required, options] of [
    ["list_repos", {}, { display: null }],
    ["list_notes", {}, { repo: null, path: null, offset: null, display: null }],
    ["search_notes", { query: "kv" }, { repo: null }],
    ["read_note", { repo: "a/b", path: "note.md" }, { phrase: null }],
  ]) {
    const tool = notes.tools[name];
    const expected = await tool.execute(required);
    const args = calls.at(-1);
    assert.deepEqual(await tool.execute({ ...required, ...options }), expected);
    assert.deepEqual(calls.at(-1), args);
  }
  assert.equal(calls.length, 8);
  assert.equal(notes.inventory, undefined);
});

test("invalid arguments never spend the 64 shared lookups", async () => {
  let queries = 0;
  const { tools } = noteTools({
    /** Count only calls that reach SQLite. */
    exec() { queries++; return { toArray: () => [] }; },
  });
  for (const [name, args] of [
    ["list_repos", { display: "true" }], ["list_notes", { offset: "0" }],
    ["list_notes", { repo: false }], ["list_notes", { path: 0 }],
    ["search_notes", { query: null }], ["search_notes", { query: "kv", repo: 0 }],
    ["search_notes", { query: "kv", repository: "a/b" }], ["search_notes", { query: "kv ".repeat(13) }],
    ["read_note", { repo: null, path: "x" }], ["read_note", { repo: "a/b", path: "" }],
    ["read_note", { repo: "a/b", path: "x", focus: "abc" }],
    ["read_note", { repo: "a/b", path: "x", phrase: "x".repeat(161) }],
  ]) {
    assert.match(await tools[name].execute(args), /Invalid|Expected|Supply|Use 1–12/);
  }
  assert.equal(queries, 0);
  for (let i = 0; i < 64; i++) await tools.list_repos.execute({});
  assert.equal(queries, 64);
  assert.equal(await tools.list_notes.execute({}), "Lookup limit reached.");
  assert.equal(queries, 64);
});
