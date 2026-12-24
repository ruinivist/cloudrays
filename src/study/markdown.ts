/*
 * Read authored cards without touching the checkout or the database.
 *
 *   card file -> code-aware lines -> heading / marker blocks -> cards
 *
 * Scan a same-width copy with code hidden, then slice the original Markdown
 * so literal examples and math survive both masking and hint extraction.
 */

export type AuthoredCard = {
  slug: string;
  path: string;
  source: string | null;
  kind: "qa" | "cloze";
  prompt: string;
  answer: string;
  hints: string[];
};

/** Hide code from structural matching without changing offsets or line numbers. */
function scan(text: string, unclosed: (line: number) => void) {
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

/** Keep the explanation in the stored answer, ignoring literal examples in code. */
export function answerParts(answer: string) {
  if (!answer.includes("<!-- explanation -->")) return [answer];
  const parts = [""];
  for (const { raw, visible } of scan(answer, () => {})) {
    if (raw === visible && visible.trim() === "<!-- explanation -->") parts.push("");
    else parts[parts.length - 1] += raw + "\n";
  }
  return parts.map((part) => part.trim());
}

/** Separate the outer question and answer from nested hints in reading order. */
function question(raw: string, visible: string, fail: (offset: number, reason: string) => void) {
  const stack: { summary: string; body: string }[] = [];
  const hints: string[] = [];
  let cursor = 0;
  let summary = false;
  let prompt = "";
  let answer = "";

  for (const tag of visible.matchAll(/<\/?(?:details|summary)\b[^>\n]*>?/gi)) {
    const current = stack.at(-1);
    const content = raw.slice(cursor, tag.index);
    const malformed = "malformed details or summary";
    if ((!current || !current.summary) && !summary && content.trim()) {
      return fail(cursor, malformed);
    }
    cursor = tag.index + tag[0].length;
    if (current && !summary) current.body += content;

    if (tag[0] === "<details>") {
      if (summary || answer || stack.length >= 2 || (current && !current.summary)) {
        return fail(tag.index, malformed);
      }
      stack.push({ summary: "", body: "" });
    } else if (tag[0] === "<summary>") {
      if (!current || summary || current.summary) return fail(tag.index, malformed);
      summary = true;
    } else if (tag[0] === "</summary>") {
      if (!current || !summary) return fail(tag.index, malformed);
      current.summary = content.trim();
      if (stack.length === 2 && current.summary !== "Hint")
        return fail(tag.index, "expected Hint summary");
      if (!current.summary) return fail(tag.index, "empty question");
      summary = false;
    } else if (tag[0] === "</details>" && current && current.summary && !summary) {
      if (!current.body.trim())
        return fail(tag.index, stack.length === 2 ? "empty hint" : "empty answer");
      stack.pop();
      if (stack.length) hints.push(current.body.trim());
      else {
        prompt = current.summary;
        answer = current.body.trim();
      }
    } else return fail(tag.index, malformed);
  }
  if (stack.length || !answer) return fail(0, "unclosed details or summary");
  if (raw.slice(cursor).trim())
    return fail(cursor + raw.slice(cursor).search(/\S/), "unexpected text after details");
  const parts = answerParts(answer);
  if (parts.length > 2 || parts.includes(""))
    return fail(0, "expected an answer and one nonempty explanation");
  return { kind: "qa" as const, prompt, answer, hints };
}

/** Mask all blanks together and remove only their delimiters on reveal. */
function cloze(raw: string, visible: string, fail: (offset: number, reason: string) => void) {
  const tag = visible.search(/<\/?(?:details|summary)\b/i);
  if (tag !== -1) return fail(tag, "malformed details or summary");
  let prompt = "";
  let answer = "";
  let cursor = 0;
  // Clozes apply to the original Markdown, including code hidden from tag matching.
  for (const match of raw.matchAll(/⟦([^⟦⟧]*)⟧|[⟦⟧]/g)) {
    const blank = match[1];
    if (blank === undefined) return fail(match.index, "unmatched cloze delimiter");
    if (!blank.trim()) return fail(match.index, "empty cloze blank");
    const prefix = raw.slice(cursor, match.index);
    cursor = match.index + match[0].length;
    prompt += prefix + "[...]";
    answer += prefix + blank;
  }
  if (!cursor) return fail(0, "missing cloze blank");
  const tail = raw.slice(cursor);
  return {
    kind: "cloze" as const,
    prompt: (prompt + tail).trim(),
    answer: (answer + tail).trim(),
    hints: [],
  };
}

/** Parse card files and resolve optional note paths without reading note contents. */
export function validateDeck(
  repository: string,
  files: ReadonlyMap<string, string>,
  paths = files,
) {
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
    const lines = scan(text, (line) => errors.push(`${path}:${line}: unclosed code fence`));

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
      const parse = /^\s*<details>/.test(raw) ? question : cloze;
      const fields = parse(raw, syntax, (offset, reason) => {
        const number = line + raw.slice(0, offset).split("\n").length;
        errors.push(`${path}:${number}: ${reason}`);
      });
      if (fields) cards.push({ slug, path: note, source, ...fields });
    }
  }
  return { cards: errors.length ? [] : cards, errors };
}
