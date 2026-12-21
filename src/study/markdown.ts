/*
 * Read authored cards without touching the checkout or the database.
 *
 *   note + mirror -> code-aware lines -> heading / marker blocks -> cards
 *
 * Scan a same-width copy with code hidden, then slice the original Markdown
 * so literal examples and math survive both masking and hint extraction.
 */

export type AuthoredCard = {
  slug: string;
  source: string;
  kind: "qa" | "cloze";
  prompt: string;
  answer: string;
  hints: string[];
};

/** Hide code from structural matching without changing offsets or line numbers. */
function scan(text: string) {
  let fence = "";
  const anchors = new Set<string>();

  return text.split(/\r?\n/).map((raw, index) => {
    const run = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
    const literal = Boolean(fence || run);
    if (!fence && run) fence = run;
    else if (fence && run?.startsWith(fence) && raw.trim() === run) fence = "";

    const visible = literal ? " ".repeat(raw.length)
      : raw.replace(/(`+)(?!`).*?(?<!`)\1(?!`)/g, match => " ".repeat(match.length));
    const heading = /^ {0,3}#{1,6}[ \t]+(.+)/.exec(raw);
    let anchor;
    if (!literal && heading) {
      const base = heading[1].trim().toLowerCase()
        .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
        .replace(/[^\p{L}\p{M}\p{N}_ -]/gu, "").trim().replaceAll(" ", "-");
      anchor = base;
      for (let n = 1; anchors.has(anchor); n++) anchor = `${base}-${n}`;
      anchors.add(anchor);
    }
    return { raw, visible, anchor, line: index + 1 };
  });
}

/** Separate the outer question and answer from nested hints in reading order. */
function question(raw: string, visible: string) {
  const stack: { summary: string; body: string }[] = [];
  const hints: string[] = [];
  let cursor = 0;
  let summary = false;
  let prompt = "";
  let answer = "";

  for (const tag of visible.matchAll(/<\/?(?:details|summary)>/g)) {
    const current = stack.at(-1);
    const content = raw.slice(cursor, tag.index);
    cursor = tag.index + tag[0].length;
    if (current && !summary) current.body += content;

    if (tag[0] === "<details>") {
      stack.push({ summary: "", body: "" });
    } else if (tag[0] === "<summary>") {
      summary = true;
    } else if (tag[0] === "</summary>") {
      if (current) current.summary = content.trim();
      summary = false;
    } else if (current) {
      stack.pop();
      if (stack.length) hints.push(current.body.trim());
      else {
        prompt = current.summary;
        answer = current.body.trim();
      }
    }
  }
  return { kind: "qa" as const, prompt, answer, hints };
}

/** Mask all blanks together and remove only their delimiters on reveal. */
function cloze(raw: string, visible: string) {
  let prompt = "";
  let answer = "";
  let cursor = 0;
  for (const blank of visible.matchAll(/==([\s\S]*?)==/g)) {
    const prefix = raw.slice(cursor, blank.index);
    cursor = blank.index + blank[0].length;
    prompt += prefix + "[...]";
    answer += prefix + raw.slice(blank.index + 2, cursor - 2);
  }
  const tail = raw.slice(cursor);
  return { kind: "cloze" as const, prompt: (prompt + tail).trim(), answer: (answer + tail).trim(), hints: [] };
}

/** Resolve root mirrors against the original notes in one repository snapshot. */
export function validateDeck(repository: string, files: ReadonlyMap<string, string>) {
  const cards: AuthoredCard[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  for (const [path, text] of files) {
    if (!path.startsWith("sr/") || !/\.md$/i.test(path)) continue;
    const note = path.slice(3);
    const url = `https://github.com/${repository}/blob/main/${note.split("/").map(encodeURIComponent).join("/")}`;
    const anchors = new Set(scan(files.get(note) ?? "").map(line => line.anchor));
    const lines = scan(text);
    let source = url;

    for (let i = 0; i < lines.length;) {
      const { visible, anchor, line } = lines[i++];
      if (anchor !== undefined) {
        if (!anchors.has(anchor)) warnings.push(`${path}:${line}: heading not found in source`);
        source = `${url}#${anchor}`;
        continue;
      }

      const marker = /^\s*<!--\s*sr:([\w-]+)\s*-->\s*$/.exec(visible);
      if (!marker) continue;
      const start = i;
      while (i < lines.length && lines[i].anchor === undefined && !/^\s*<!--\s*sr:/.test(lines[i].visible)) i++;
      const body = lines.slice(start, i);
      const raw = body.map(row => row.raw).join("\n");
      const syntax = body.map(row => row.visible).join("\n");
      const parse = /^\s*<details>/.test(syntax) ? question : cloze;
      cards.push({ slug: marker[1], source, ...parse(raw, syntax) });
    }
  }
  return { cards, errors, warnings };
}
