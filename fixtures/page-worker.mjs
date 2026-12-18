/*
 * Run page extraction in workerd with no live network.
 *
 *   test -> fixture -> fetchPage -> queued responses
 *
 * Record every attempt so a failed request cannot hide an unsafe hop.
 */

import { fetchPage } from "../src/tools/page.ts";

const calls = [];
let replies;
globalThis.fetch = async (url, { method, redirect, headers, signal }) => {
  calls.push({ url, method, redirect, headers: [...new Headers(headers)], signal: !!signal });
  const reply = replies.shift();
  if (!reply) throw new Error("private network details");
  const { text, repeat = 1, status, type = "text/plain", location } = reply;
  return new Response(text?.repeat(repeat), {
    status,
    headers: location ? { location } : { "content-type": type },
  });
};

export default {
  /** Return the observed requests alongside the result or sanitized failure. */
  async fetch(request) {
    const input = await request.json();
    calls.length = 0;
    replies = input.replies;
    try {
      const page = await fetchPage(input.url, AbortSignal.timeout(5000));
      return Response.json({ calls, page });
    } catch (error) {
      return Response.json({ calls, error: error.message });
    }
  },
};
