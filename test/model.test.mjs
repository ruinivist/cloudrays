/*
 * Workers AI adapter tests
 *
 *   local binding stub --> real createAI and generateText --> reply string
 *           |
 *           +-- successful answer  -> one call, returned text
 *           +-- repeated searches  -> three steps, limit guidance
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
import { generateStudyReply } from "../src/model.ts";

test("the Workers AI provider returns a model reply in one call", async () => {
  let calls = 0;
  const binding = {
    /** Simulate a successful Workers AI response without a network call. */
    async run(model) {
      calls++;
      assert.ok(model.startsWith("@cf/"));
      return Response.json({
        choices: [{ index: 0, message: { role: "assistant", content: "An answer." }, finish_reason: "stop" }],
        usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 },
      });
    },
  };

  assert.equal(await generateStudyReply(binding, "A prompt", "one-call"), "An answer.");
  assert.equal(calls, 1);
});

test("a model that keeps asking for tools stops at three calls without logging content", async (t) => {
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
  assert.match(reply, /turn limit/);
  assert.equal(calls, 3);
  assert.equal(queries, 2);
  const steps = events.filter(event => event.event === "model.step");
  assert.deepEqual(steps.map(event => event.step), [1, 2, 3]);
  assert.deepEqual(steps[0].tools, ["search_notes"]);
  assert.match(steps[0].sources[0], /note\.md$/);
  assert.equal(events.at(-1).event, "model.limit");
  assert.equal(events.at(-1).step, 3);
  assert.ok(events.every(event => event.runId === "bounded"));
  assert.doesNotMatch(JSON.stringify(events), /private/);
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
