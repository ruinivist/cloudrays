/*
 * Workers AI adapter tests
 *
 *   local binding stub --> real createAI and generateText --> reply string
 *           |
 *           +-- successful answer  -> one call, returned text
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
