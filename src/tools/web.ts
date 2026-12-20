/*
 * Web lookups for a single fresh owner turn.
 *
 *   first model step -> reserve Basic credit -> Tavily snippets + links
 *   owner links or those search results -> one page -> numbered text
 *
 * With prior messages, only an exact phrase from this DM can leave as a query.
 * Only fetch exact known URLs, not arbitrary strings derived from tool data.
 * Reserve before awaiting I/O so parallel calls and timeouts cannot overspend.
 */

import { jsonSchema, tool } from "ai";
import { attempt, rejectTool } from "../turn.ts";
import type { noteTools } from "./notes.ts";
import { boundedBody, fetchPage, publicUrl } from "./page.ts";

const quota = "Tavily's free search limit is reached. Try after the reset or send a public URL instead.";
const unavailable = "Web search failed. Try again later or send a public URL instead.";
const badPage = "I couldn't read that page. Send a public HTTP or HTTPS link to a text or HTML page.";

/** Permit only links supplied in this DM or by this turn's search response. */
export function webTools(
  prompt: string, key: string | undefined, sql: SqlStorage, signal: AbortSignal,
  reference: ReturnType<typeof noteTools>["reference"], firstStep: () => boolean,
  hasHistory: boolean,
) {
  const links = new Set<string>();
  for (const match of prompt.matchAll(/https?:\/\/[^\s<>"`]+/gi)) {
    let raw = match[0];
    if (prompt[match.index - 1] !== "<" || prompt[match.index + raw.length] !== ">") {
      raw = raw.replace(/[.,;!?]+$/, "");
      if (raw.endsWith(")") && !raw.includes("(")) raw = raw.slice(0, -1);
    }
    const url = publicUrl(raw);
    if (url) links.add(url);
  }
  let searched = false;
  let fetched = false;
  let failure: string | undefined;

  /** Preserve actionable errors even if the model ignores the tool result. */
  function fail(message: string) {
    if (!failure || message === quota) failure = message;
    return message;
  }

  const tools = {
    web_search: tool({
      description: "Search once in step one. Copy one exact public phrase from the latest user message, never history.",
      inputSchema: jsonSchema<{ query: string }>({
        type: "object", required: ["query"], additionalProperties: false,
        properties: { query: { type: "string", minLength: 1, maxLength: 300 } },
      }),
      /** One authenticated Basic request, with no retries or automatic upgrades. */
      async execute(input) {
        if (searched || !firstStep()) return "Search is only available once before reading sources.";
        if (typeof input?.query !== "string" || !input.query.trim() || input.query.length > 300 || Object.keys(input).length !== 1)
          return rejectTool("web_search", "Invalid search query.");
        searched = true;
        if (hasHistory && !prompt.includes(input.query.trim())) {
          return rejectTool("web_search", fail("Please include the exact words to search for in your message. I won't send chat history to Tavily."));
        }
        if (!key?.trim()) return fail("Set TAVILY_API_KEY in Workers to enable web search.");
        try {
          const month = new Date(Date.now()).toISOString().slice(0, 7);
          const reserved = sql.exec(`INSERT INTO search_usage (month, attempts) VALUES (?, 1)
            ON CONFLICT(month) DO UPDATE SET attempts = attempts + 1 WHERE attempts < 1000`, month);
          if (!reserved.rowsWritten) return fail(quota);

          const response = await attempt("web.search", "https://api.tavily.com/search", {
            method: "POST", redirect: "manual", signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ query: input.query.trim(), search_depth: "basic", auto_parameters: false,
              max_results: 3, include_answer: false, include_raw_content: false }),
          });
          if (response.status !== 200) {
            await response.body?.cancel();
            if (response.status === 432 || response.status === 433) return fail(quota);
            if (response.status === 429) return fail("Tavily is rate-limited. Try again shortly.");
            if (response.status === 401) return fail("Check TAVILY_API_KEY in Workers.");
            return fail(unavailable);
          }

          const data = await new Response(boundedBody(response, 128 * 1024)).json<{ results?: unknown }>();
          if (!Array.isArray(data?.results)) return fail(unavailable);
          const results = [];
          for (const item of data.results.slice(0, 3)) {
            if (typeof item?.url !== "string" || typeof item.content !== "string" || !item.content.trim()) continue;
            const url = publicUrl(item.url);
            if (!url) continue;
            const source = reference(url);
            if (!source) continue;
            links.add(url);
            results.push({ source: source.id, url, text: item.content.slice(0, 1000) });
          }
          return results.length ? results : fail("No usable web results. Try another query or send a public URL.");
        } catch {
          return fail(unavailable);
        }
      },
    }),
    fetch_url: tool({
      description: "Read one exact public URL supplied by the owner or returned by web_search. Returns numbered page text.",
      inputSchema: jsonSchema<{ url: string }>({
        type: "object", required: ["url"], additionalProperties: false,
        properties: { url: { type: "string", minLength: 1, maxLength: 2048 } },
      }),
      /** Pass no credentials, prompt content or model-generated query parameters. */
      async execute(input) {
        if (fetched) return "Page limit reached.";
        const url = typeof input?.url === "string" && publicUrl(input.url);
        if (!url || !links.has(url) || input.url.length > 2048 || Object.keys(input).length !== 1)
          return rejectTool("fetch_url", "URL unavailable. Use the conversation or indexed notes instead.");
        fetched = true;
        try {
          const page = await fetchPage(url, AbortSignal.any([signal, AbortSignal.timeout(5000)]));
          const source = reference(page.url);
          if (!source) return fail("The page link won't fit in the reply. Try a shorter URL or a narrower question.");
          return { source: source.id, text: page.text };
        } catch {
          return fail(badPage);
        }
      },
    }),
  };
  return {
    tools,
    /** Surface tool failures independently of the generated answer. */
    get failure() { return failure; },
  };
}
