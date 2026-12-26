/*
 * Zero-dependency Markdown card parser producing AuthoredCards matching the D1
 * `cards` table shape, without touching the checkout or the database.
 *
 * Why custom parsing instead of markdown-it: the portable `flashcards` skill
 * copies this file directly into dist/flashcards without bundling markdown-it,
 * and we need verbatim slices of the original authored Markdown and math rather
 * than rendered HTML tokens.
 *
 *   sr/*.md text
 *        |
 *        v
 *   parseDeck                    splits on headings & <!-- sr:slug -->
 *        |
 *        v
 *   maskCodeLines                returns { raw, visible, heading, line }
 *        |                       (code replaced with spaces, 1:1 offsets)
 *        +--- starts with <details> ? ---+
 *        |                               |
 *        v                               v
 *   parseQa                          parseCloze
 *   (unwrap outer <details>)             |
 *        +---------------+---------------+
 *                        |
 *                        v
 *        extractHintsAndExplanation
 *        (strips top-level Hint & Explanation <details> blocks;
 *         keeps span map so cloze errors report original raw lines)
 *                        |
 *                        v
 *        AuthoredCard[] (or [] if any error is found)
 *
 * Main decisions and failure paths:
 * - `maskCodeLines` creates a scratch `visible` view with fenced code blocks and
 *   inline backtick spans blanked out so code examples containing `#`, `<details>`,
 *   or `<!-- sr:... -->` never break card structure; `raw` stays untouched.
 * - `extractHintsAndExplanation` treats `Hint` (multiple, ordered) and
 *   `Explanation` (at most one) identically except for their summary label and
 *   cardinality. Both Q&A and cloze cards reuse it; `⟦...⟧` blanks inside hints
 *   or explanations stay literal.
 * - Any card starting with `<details>` routes to `parseQa`, so cloze cards put
 *   optional `Hint`/`Explanation` blocks after the cloze text.
 * - Any validation error withholds the whole deck (`cards: []`) so callers
 *   never preview or publish a partial snapshot.
 */

/** Type for what a markdown card looks like */
export type AuthoredCard = {
  slug: string;
  path: string;
  source: string | null;
  kind: "qa" | "cloze";
  prompt: string;
  answer: string;
  explanation: string | null;
  hints: string[];
};

/**
 * Build a code-masked view of each line so card parsing ignores literal syntax
 * inside fenced code blocks and inline backtick spans.
 *
 * Called by `parseDeck` to detect headings, slug markers, `<details>` tags,
 * and unclosed fences while keeping line/offset alignment with `raw`.
 */
function maskCodeLines(text: string, unclosed: (line: number) => void) {
  let fence = "";
  let opening = 0;

  const lines = text.split(/\r?\n/).map((raw, index) => {
    const run = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
    const literal = Boolean(fence || run);
    if (!fence && run) {
      fence = run;
      opening = index + 1;
    } else if (fence && run?.startsWith(fence) && raw.trim() === run) fence = "";

    return { raw, literal, line: index + 1 };
  });
  if (fence) unclosed(opening);

  // Code spans may cross lines but not fenced blocks or paragraph breaks.
  const visible = lines.map((row) => (row.literal ? " ".repeat(row.raw.length) : row.raw));
  for (let i = 0; i < lines.length;) {
    if (lines[i].literal || !visible[i].trim()) {
      i++;
      continue;
    }
    const start = i++;
    while (i < lines.length && !lines[i].literal && visible[i].trim()) i++;
    const masked = visible
      .slice(start, i)
      .join("\n")
      .replace(/(?<![\\`])(?:\\\\)*(`+)(?!`)[^]*?(?<!`)\1(?!`)/g, (match) =>
        match.replace(/[^\n]/g, " "),
      );
    masked.split("\n").forEach((line, n) => {
      visible[start + n] = line;
    });
  }
  return lines.map(({ raw, line }, index) => {
    const heading = /^ {0,3}#{1,6}[ \t]+.+/.test(raw) && visible[index].trimStart().startsWith("#");
    return { raw, visible: visible[index], heading, line };
  });
}

const detailsTag = /<\/?(?:details|summary)\b[^>\n]*>?/gi;

/** Extract top-level Hint and Explanation `<details>` blocks from a card body. */
function extractHintsAndExplanation(
  raw: string,
  visible: string,
  fail: (offset: number, reason: string) => void,
) {
  const hints: string[] = [];
  const spans: [number, number][] = [];
  let explanation: string | null = null;
  let body = "";
  let cursor = 0;
  let open: { summary: string; body: string } | null = null;
  let inSummary = false;

  for (const tag of visible.matchAll(detailsTag)) {
    const content = raw.slice(cursor, tag.index);
    const malformed = "malformed details or summary";
    if (open && !open.summary && !inSummary && content.trim()) return fail(cursor, malformed);
    if (!open) {
      spans.push([cursor, tag.index]);
      body += content;
    } else if (!inSummary && open.summary) open.body += content;
    cursor = tag.index + tag[0].length;

    if (tag[0] === "<details>") {
      if (open) return fail(tag.index, malformed);
      open = { summary: "", body: "" };
    } else if (tag[0] === "<summary>") {
      if (!open || inSummary || open.summary) return fail(tag.index, malformed);
      inSummary = true;
    } else if (tag[0] === "</summary>") {
      if (!open || !inSummary) return fail(tag.index, malformed);
      const label = content.trim();
      if (label !== "Hint" && label !== "Explanation") {
        return fail(tag.index, "expected Hint or Explanation summary");
      }
      if (label === "Explanation" && explanation !== null) {
        return fail(tag.index, "duplicate explanation");
      }
      open.summary = label;
      inSummary = false;
    } else if (tag[0] === "</details>" && open && open.summary && !inSummary) {
      if (!open.body.trim()) return fail(tag.index, `empty ${open.summary.toLowerCase()}`);
      if (open.summary === "Hint") hints.push(open.body.trim());
      else explanation = open.body.trim();
      open = null;
    } else return fail(tag.index, malformed);
  }
  if (open) return fail(0, "unclosed details or summary");

  spans.push([cursor, raw.length]);
  const joined = body + raw.slice(cursor);
  const leading = joined.length - joined.trimStart().length;

  /** Map an offset in the stripped, trimmed body back to its original offset in `raw`. */
  function toRawOffset(offset: number) {
    let remaining = offset + leading;
    for (const [start, end] of spans) {
      const length = end - start;
      if (remaining < length) return start + remaining;
      remaining -= length;
    }
    return raw.length;
  }

  return { body: joined.trim(), hints, explanation, toRawOffset };
}

/** Unwrap the outer Q&A `<details>` block and extract its hints and explanation. */
function parseQa(raw: string, visible: string, fail: (offset: number, reason: string) => void) {
  const tags = Array.from(visible.matchAll(detailsTag));
  const [open, openSummary, closeSummary] = tags;
  if (!open || open[0] !== "<details>") return fail(0, "malformed details or summary");
  if (!openSummary || !closeSummary) return fail(0, "unclosed details or summary");
  if (
    openSummary[0] !== "<summary>" ||
    raw.slice(open.index + open[0].length, openSummary.index).trim() ||
    closeSummary[0] !== "</summary>"
  ) {
    return fail(openSummary.index, "malformed details or summary");
  }

  const prompt = raw.slice(openSummary.index + openSummary[0].length, closeSummary.index).trim();
  if (!prompt) return fail(closeSummary.index, "empty question");

  let depth = 1;
  let closeIndex = -1;
  for (let i = 3; i < tags.length; i++) {
    const tag = tags[i];
    if (tag[0] === "<details>") depth++;
    else if (tag[0] === "</details>") {
      if (--depth === 0) {
        closeIndex = i;
        break;
      }
    } else if (/^<\/?details\b/i.test(tag[0])) {
      return fail(tag.index, "malformed details or summary");
    }
  }
  if (closeIndex === -1) return fail(0, "unclosed details or summary");

  const outerClose = tags[closeIndex];
  const after = outerClose.index + outerClose[0].length;
  const trailing = tags[closeIndex + 1];
  if (trailing) return fail(trailing.index, "malformed details or summary");
  if (raw.slice(after).trim()) {
    return fail(after + raw.slice(after).search(/\S/), "unexpected text after details");
  }

  const innerStart = closeSummary.index + closeSummary[0].length;
  const aids = extractHintsAndExplanation(
    raw.slice(innerStart, outerClose.index),
    visible.slice(innerStart, outerClose.index),
    (offset, reason) => fail(innerStart + offset, reason),
  );
  if (!aids) return;
  if (!aids.body) return fail(outerClose.index, "empty answer");
  return {
    kind: "qa" as const,
    prompt,
    answer: aids.body,
    explanation: aids.explanation,
    hints: aids.hints,
  };
}

/** Extract hints and explanation, then validate all `⟦...⟧` blanks in the remaining body.
 *  Keep `⟦...⟧` markers in `prompt` so the browser renders styled blanks and reveals them in place. */
function parseCloze(raw: string, visible: string, fail: (offset: number, reason: string) => void) {
  const aids = extractHintsAndExplanation(raw, visible, fail);
  if (!aids) return;
  const text = aids.body;
  let answer = "";
  let cursor = 0;
  // Clozes apply to the original Markdown, including code hidden from tag matching.
  for (const match of text.matchAll(/⟦([^⟦⟧]*)⟧|[⟦⟧]/g)) {
    const blank = match[1];
    if (blank === undefined)
      return fail(aids.toRawOffset(match.index), "unmatched cloze delimiter");
    if (!blank.trim()) return fail(aids.toRawOffset(match.index), "empty cloze blank");
    const prefix = text.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    answer += prefix + blank;
  }
  if (!cursor) return fail(0, "missing cloze blank");
  return {
    kind: "cloze" as const,
    prompt: text.trim(),
    answer: (answer + text.slice(cursor)).trim(),
    explanation: aids.explanation,
    hints: aids.hints,
  };
}

/** Parse card files and resolve optional note paths without reading note contents. */
export function parseDeck(repository: string, files: ReadonlyMap<string, string>, paths = files) {
  const cards: AuthoredCard[] = [];
  const errors: string[] = [];
  const slugs = new Map<string, string>();

  for (const [path, text] of files) {
    if (!path.startsWith("sr/") || !/\.md$/i.test(path)) continue;
    const note = path.slice(3);
    const source =
      !note.startsWith("sr/") && paths.has(note)
        ? `https://github.com/${repository}/blob/main/${note.split("/").map(encodeURIComponent).join("/")}`
        : null;
    const lines = maskCodeLines(text, (line) =>
      errors.push(`${path}:${line}: unclosed code fence`),
    );

    for (let i = 0; i < lines.length;) {
      const { visible, heading, line } = lines[i++];
      if (heading) continue;

      const marker = /^\s*<!--\s*sr:([\w-]+)\s*-->\s*$/.exec(visible);
      const location = `${path}:${line}`;
      if (!marker) {
        if (visible.trim()) errors.push(`${location}: missing or invalid slug marker`);
        continue;
      }
      const slug = marker[1];
      const first = slugs.get(slug);
      if (first) errors.push(`${location}: duplicate slug; first declared at ${first}`);
      else slugs.set(slug, location);

      const start = i;
      while (i < lines.length && !lines[i].heading && !/^\s*<!--\s*sr\b/i.test(lines[i].visible))
        i++;
      const body = lines.slice(start, i);
      const raw = body.map((row) => row.raw).join("\n");
      const syntax = body.map((row) => row.visible).join("\n");
      if (!raw.trim()) {
        errors.push(`${location}: missing card body`);
        continue;
      }
      const fail = (offset: number, reason: string) => {
        const number = line + raw.slice(0, offset).split("\n").length;
        errors.push(`${path}:${number}: ${reason}`);
      };
      const fields = /^\s*<details>/.test(raw)
        ? parseQa(raw, syntax, fail)
        : parseCloze(raw, syntax, fail);
      if (fields) cards.push({ slug, path: note, source, ...fields });
    }
  }
  return { cards: errors.length ? [] : cards, errors };
}
