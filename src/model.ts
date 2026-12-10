/*
 * One model turn on Workers AI
 *
 *   StudyAgent.chat(binding, prompt, runId)
 *                     |
 *                     v
 *       createAI + one generateText call
 *            512 output tokens / 18s abort signal / no retries
 *                     |
 *             +-------+----------------+
 *             |                        |
 *             v                        v
 *       text or empty reply        provider failure
 *                                      |
 *                            3036 / other 429 / other
 *                                      |
 *                              owner-facing message
 *
 * The `@cf/` model ID and Workers AI binding keep this call on Cloudflare.
 * There is no alternate provider, tool loop, or retry in this slice. The
 * abort signal sets the generation deadline; sending the Discord reply
 * happens separately in discord.ts.
 *
 * The daily allowance and temporary capacity can both produce HTTP 429.
 * Review the provider code check before the general status check. The
 * returned string is safe to show to the owner; raw provider errors, prompt
 * text, and reply text are not logged. Model name, timing, and available token
 * counts are enough to follow the turn by run ID.
 */

import { CloudflareAIError, createAI } from "agents/models/ai-sdk";
import { generateText } from "ai";

const model = "@cf/zai-org/glm-4.7-flash";

/** Return a bounded Workers AI reply or an error message the owner can act on. */
export async function generateStudyReply(binding: Ai, prompt: string, runId: string) {
  const started = Date.now();

  try {
    // Direct Workers AI binding; no external provider.
    const ai = createAI({ binding });

    // One bounded call to protect the free quota.
    const { text, usage } = await generateText({
      model: ai(model),
      prompt,
      maxOutputTokens: 512,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(18_000),
    });

    // Usage metrics without the prompt or reply text.
    console.log({
      event: "model.reply",
      runId,
      model,
      ms: Date.now() - started,
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
    });

    return text.trim() || "The model returned no answer.";
  } catch (error) {
    // Daily quota and temporary capacity both report HTTP 429.
    const provider = error instanceof CloudflareAIError ? error : undefined;
    const data = provider?.data;
    const quotaExceeded = data !== null && typeof data === "object" && "code" in data && data.code === 3036;
    const outcome = quotaExceeded ? "daily_quota" : provider?.status === 429 ? "rate_limited" : "unavailable";

    console.warn({ event: "model.failure", runId, model, ms: Date.now() - started, outcome });

    // Retry guidance without exposing provider details.
    if (outcome === "daily_quota") return "The free Workers AI allowance is exhausted. Try again after it resets at 00:00 UTC.";
    if (outcome === "rate_limited") return "Workers AI is temporarily rate-limited. Try again shortly.";
    return "Workers AI could not complete this request. Try again later.";
  }
}
