/*
 * Read public pages without forwarding credentials or running scripts.
 *
 *   URL -> validate each hop -> bounded stream -> readable text -> UTF-8 cap
 *
 * Workers global fetch filters private addresses at connection time. Keep
 * redirects manual so the same hostname policy applies before every GET.
 */

import { attempt } from "../turn.ts";

const unsafeSyntax = /[\x00-\x1f\x7f-\x9f\\]/;
const reserved = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|private|arpa|test|example|invalid|onion|alt|example\.(?:com|net|org))$/;

/** Canonicalize public DNS names, rejecting IPs after URL normalizes shorthand. */
export function publicUrl(raw: string): string | undefined {
  if (unsafeSyntax.test(raw) || !/^https?:\/\/[^/?#@]+(?:[/?#]|$)/i.test(raw)) return;
  const url = URL.parse(raw);
  if (!url || url.username || url.password || url.port) return;

  const host = url.hostname.replace(/\.$/, "");
  if (host.length > 253 || !host.includes(".") || reserved.test(host) || /\.\d+$/.test(host)) return;
  if (host.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return;

  url.hash = "";
  return url.href;
}

/** Count delivered bytes even when Content-Length is absent or misleading. */
export function boundedBody(response: Response, limit: number): ReadableStream<Uint8Array> {
  if (!response.body) throw new Error("Missing body");
  return response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    /** Stop the upstream reader before forwarding an oversized chunk. */
    transform(chunk, controller) {
      limit -= chunk.byteLength;
      if (limit < 0) throw new Error("Body too large");
      controller.enqueue(chunk);
    },
  }));
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Remove noisy subtrees before collecting text, preserving inline word boundaries. */
async function htmlText(response: Response): Promise<string> {
  const clean = new HTMLRewriter()
    .on("head,script,style,noscript,template,nav,aside,footer,form,svg,iframe,[hidden],[aria-hidden=true],[role=navigation]", {
      element: element => { element.remove(); },
    })
    .transform(response);

  const parts: string[] = [];
  await new HTMLRewriter()
    .on("p,div,br,hr,li,h1,h2,h3,h4,h5,h6,td,th,section,article,pre,blockquote,header,main", {
      element: element => {
        parts.push(" ");
        if (!["br", "hr"].includes(element.tagName)) element.onEndTag(() => { parts.push(" "); });
      },
    })
    .onDocument({ text: chunk => { parts.push(chunk.text); } })
    .transform(clean).arrayBuffer();

  return parts.join("").replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#[xX][\da-fA-F]+);/g, (_, code: string) => {
    if (!code.startsWith("#")) return entities[code];
    const n = Number(code.slice(1).replace(/^[xX]/, "0x"));
    return n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "�";
  });
}

/** Return only a validated final URL and a bounded excerpt, never upstream errors. */
export async function fetchPage(url: string, signal: AbortSignal): Promise<{ url: string; text: string }> {
  try {
    for (let hop = 0; hop <= 3; hop++) {
      const target = publicUrl(url);
      if (!target) break;
      signal.throwIfAborted();
      const response = await attempt("web.fetch", target, { method: "GET", redirect: "manual", signal });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get("location");
        if (!location || unsafeSyntax.test(location)) break;
        // Preserve raw authorities for validation before URL drops empty credentials.
        if (location.startsWith("//")) url = new URL(target).protocol + location;
        else if (/^[a-z][a-z\d+.-]*:/i.test(location)) url = location;
        else url = new URL(location, target).href;
        continue;
      }

      const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (response.status !== 200 || (type !== "text/html" && type !== "text/plain")) {
        await response.body?.cancel();
        break;
      }
      const body = new Response(boundedBody(response, 1024 * 1024));
      const raw = type === "text/html" ? await htmlText(body) : await body.text();
      const bytes = new Uint8Array(8000);
      const { written } = new TextEncoder().encodeInto(raw.replace(/\s+/g, " ").trim(), bytes);
      if (!written) break;
      return { url: target, text: new TextDecoder().decode(bytes.subarray(0, written)) };
    }
  } catch {
    // Network and parser errors may include private query strings.
  }
  throw new Error("Page unavailable");
}
