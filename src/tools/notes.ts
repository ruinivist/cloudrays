/*
 * Read-only tools for one chat turn
 *
 *   inventory -> current repos or linked note titles -> discovery or direct reply
 *   keywords -> quoted FTS5 terms -> short matches --+
 *   repo/path -> exact lookup -> focused passage ---+--> numbered sources
 *                                                       |
 *                                Discord links to imported commits and web pages
 *
 * Check the current allowlist and revision on every query. Never use model
 * text to build links. Share the reference budget with verified web URLs.
 * Only SQLite rows can populate passages for practice and enrollment.
 */

import { jsonSchema, tool, type JSONSchema7 } from "ai";
import { rejectTool } from "../turn.ts";

type Passage = { repo: string; path: string; revision: string; registration: string; text: string };
const current = `FROM notes JOIN repos ON repos.full_name = notes.repo AND repos.revision = notes.revision`;

/** Reject unknown filters before a typo can silently broaden a lookup. */
function onlyKeys(input: unknown, keys: string[]) {
  return input !== null && typeof input === "object" && !Array.isArray(input) &&
    Object.keys(input).every(key => keys.includes(key));
}

/** Pin each link to the imported commit, including paths with Markdown punctuation. */
function noteUrl({ repo, path, revision }: Passage) {
  const encoded = path.split("/").map(encodeURIComponent).join("/").replaceAll("(", "%28").replaceAll(")", "%29");
  return `https://github.com/${repo}/blob/${revision}/${encoded}`;
}

/** Share a lookup budget and a deduplicated source list across model steps. */
export function noteTools(sql: SqlStorage) {
  const sources = new Map<string, { id: number; passages: Passage[] }>();
  let remaining = 64;
  let sourceChars = 0;

  /** Number each verified URL once and reserve space for its complete link. */
  function reference(url: string) {
    let source = sources.get(url);
    if (!source && sourceChars + url.length + 12 <= 1300) {
      source = { id: sources.size + 1, passages: [] };
      sources.set(url, source);
      sourceChars += url.length + 12;
    }
    return source;
  }

  /** Give the model only passages whose references fit the Discord reply. */
  function passages(rows: Passage[]) {
    const results = [];
    for (const row of rows) {
      const { repo, path, text } = row;
      const source = reference(noteUrl(row));
      if (!source) continue;
      source.passages.push(row);
      results.push({ source: source.id, repo, path, text });
    }
    return results;
  }

  // Render inventory directly so the model cannot add topics or rewrite names.
  const display: JSONSchema7 = { type: ["boolean", "null"], description: "True only when the list itself is the complete reply." };
  let inventory: string | undefined;
  const tools = {
    list_repos: tool({
      description: "List indexed repositories and note counts for discovery or display.",
      inputSchema: jsonSchema<{ display?: boolean | null }>({ type: "object", properties: { display }, additionalProperties: false }),
      /** Include registered repositories even when the last import had no Markdown. */
      async execute(input) {
        const display = input?.display;
        if (!onlyKeys(input, ["display"]) ||
            (display != null && typeof display !== "boolean")) return rejectTool("list_repos", "Expected only optional display.");

        if (remaining-- <= 0) return "Lookup limit reached.";
        const rows = sql.exec<{ name: string; total: number }>(`
          SELECT full_name AS name, count(notes.rowid) AS total FROM repos
          LEFT JOIN notes ON notes.repo = repos.full_name AND notes.revision = repos.revision
          GROUP BY full_name ORDER BY full_name`).toArray();
        const result = rows.map(({ name, total }) => `\`${name}\` — ${total} note${total === 1 ? "" : "s"}`).join("\n")
          || "No repositories yet. Use /repo add.";
        if (display === true) inventory = result;
        return result;
      },
    }),
    list_notes: tool({
      description: "List indexed notes for discovery or display. " +
        "Optional owner/repo, literal path fragment, and zero-based offset for more results.",
      inputSchema: jsonSchema<{ repo?: string | null; path?: string | null; offset?: number | null; display?: boolean | null }>({
        type: "object", additionalProperties: false, properties: {
          repo: { type: ["string", "null"], maxLength: 140 }, path: { type: ["string", "null"], maxLength: 1300 },
          display, offset: { type: ["integer", "null"], minimum: 0, maximum: 8000 },
        },
      }),
      /** Keep the path and first Markdown heading together with their pinned link. */
      async execute(input) {
        const display = input?.display;
        const repo = input?.repo ?? "";
        const path = input?.path ?? "";
        const offset = input?.offset ?? 0;
        if (!onlyKeys(input, ["repo", "path", "offset", "display"]) ||
            (display != null && typeof display !== "boolean") ||
            typeof repo !== "string" || repo.length > 140 || typeof path !== "string" || path.length > 1300 ||
            !Number.isInteger(offset) || offset < 0 || offset > 8000) return rejectTool("list_notes", "Invalid note selection.");
        if (remaining-- <= 0) return "Lookup limit reached.";

        const rows = sql.exec<Passage>(`
          SELECT repo, path, notes.revision, registration, substr(content, 1, 1024) AS text ${current}
          WHERE (? = '' OR repo = ?) AND instr(lower(path), lower(?)) > 0
          ORDER BY repo, path LIMIT 9 OFFSET ?`, repo, repo.toLowerCase(), path, offset).toArray();
        const lines: string[] = [];
        for (const row of rows.slice(0, 8)) {
          const title = row.text.match(/^#{1,6}[ \t]+(.+)$/m)?.[1].trim().slice(0, 80);
          const label = [row.repo, row.path, title].filter(Boolean).join(" · ").replace(/[`\r\n]/g, " ");
          const line = `${offset + lines.length + 1}. [\`${label}\`](<${noteUrl(row)}>)`;
          if (lines.join("\n").length + line.length > 1900) break;
          lines.push(line);
        }
        const result = !rows.length ? "No notes matched this selection. Use /repo list to check indexed repositories."
          : !lines.length ? "This note link is too long for Discord. Try a more specific folder."
          : lines.join("\n") + (rows.length > lines.length ? `\nMore available after ${offset + lines.length}.` : "");
        if (display === true) inventory = result;
        return result;
      },
    }),
    search_notes: tool({
      description: "Search one topic with 1–12 keywords, optionally within owner/repo. Falls back to partial matches only if all terms miss.",
      inputSchema: jsonSchema<{ query: string; repo?: string | null }>({
        type: "object", required: ["query"], additionalProperties: false, properties: {
          query: { type: "string", minLength: 1, maxLength: 160 }, repo: { type: ["string", "null"], maxLength: 140 },
        },
      }),
      /** Quote individual words so user punctuation cannot become FTS syntax. */
      async execute(input) {
        if (typeof input?.query !== "string" || input.query.length > 160 ||
            !onlyKeys(input, ["query", "repo"]))
          return rejectTool("search_notes", "Supply query and optional repo only, with up to 160 query characters.");
        const repo = input.repo ?? "";
        if (typeof repo !== "string" || repo.length > 140) return rejectTool("search_notes", "Invalid repository.");
        const words = input.query.match(/[\p{L}\p{N}]+/gu);
        if (!words?.length || words.length > 12) return rejectTool("search_notes", "Use 1–12 keywords.");
        if (remaining-- <= 0) return "Lookup limit reached.";
        const terms = words.map(word => `"${word}"`);

        // Rank within each repo first. FTS5 needs a separate MATCH for snippet outside the window.
        const query = `
          WITH hits AS (
            SELECT notes.rowid AS id, registration, rank AS score, row_number() OVER (PARTITION BY repo ORDER BY rank) AS position
            ${current} WHERE notes MATCH ? AND (? = '' OR repo = ?)
            ORDER BY position = 1 DESC, score LIMIT 6
          )
          SELECT repo, path, revision, registration, substr(snippet(notes, 2, '', '', '…', 32), 1, 480) AS text
          FROM hits JOIN notes ON notes.rowid = hits.id WHERE notes MATCH ? ORDER BY position = 1 DESC, score`;
        /** Apply the same repository and revision checks to both searches. */
        const find = (match: string) => sql.exec<Passage>(query, match, repo, repo.toLowerCase(), match).toArray();
        const exact = find(terms.join(" AND "));
        if (exact.length || terms.length === 1) return passages(exact);

        const topics = terms.filter(term => !/^"(and|or)"$/i.test(term));
        return { partial: true, matches: topics.length ? passages(find(topics.join(" OR "))) : [] };
      },
    }),
    read_note: tool({
      description: "Read a note by exact repo and path. Optionally center on a literal phrase from the excerpt.",
      inputSchema: jsonSchema<{ repo: string; path: string; phrase?: string | null }>({
        type: "object", required: ["repo", "path"], additionalProperties: false,
        properties: {
          repo: { type: "string", minLength: 1, maxLength: 140 },
          path: { type: "string", minLength: 1, maxLength: 1300 },
          phrase: { type: ["string", "null"], maxLength: 160 },
        },
      }),
      /** Slice in SQLite instead of loading a multi-megabyte note into the Worker. */
      async execute(input) {
        const { repo, path } = input ?? {};
        const phrase = input?.phrase ?? "";
        if (!onlyKeys(input, ["repo", "path", "phrase"]) || typeof repo !== "string" || !repo.trim() || repo.length > 140 ||
            typeof path !== "string" || !path.trim() || path.length > 1300 ||
            typeof phrase !== "string" || phrase.length > 160) return rejectTool("read_note", "Invalid note lookup.");
        if (remaining-- <= 0) return "Lookup limit reached.";

        return passages(sql.exec<Passage>(`
          SELECT repo, path, notes.revision, registration, substr(content, max(1, instr(content, ?) - 800), 2400) AS text
          ${current} WHERE repo = ? AND path = ? LIMIT 1`, phrase, repo.toLowerCase(), path,
        ).toArray());
      },
    }),
  };

  /** Keep numbered references intact even if Discord needs a shorter answer. */
  function cite(answer: string) {
    if (!sources.size) return answer;
    const links = Array.from(sources, ([url, { id }]) => `[${id}](<${url}>)`);
    const footer = `\n\nSources: ${links.join(" ")}`;
    return answer.slice(0, 2000 - footer.length) + footer;
  }

  return {
    tools, sources, reference, cite,
    /** Stop generation as soon as the requested list is ready. */
    get inventory() { return inventory; },
  };
}
