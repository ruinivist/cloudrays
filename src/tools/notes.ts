/*
 * Read-only tools for one chat turn
 *
 *   keywords -> quoted FTS5 terms -> short matches --+
 *   repo/path -> exact lookup -> focused passage ---+--> numbered sources
 *                                                       |
 *                                Discord links to imported commits and web pages
 *
 * Check the current allowlist and revision on every query. Never use model
 * text to build links. Share the reference budget with verified web URLs.
 * Only SQLite rows can populate passages for practice and enrollment.
 */

import { jsonSchema, tool } from "ai";

type Passage = { repo: string; path: string; revision: string; registration: string; text: string };
const current = `FROM notes JOIN repos ON repos.full_name = notes.repo AND repos.revision = notes.revision`;

/** Share a lookup budget and a deduplicated source list across model steps. */
export function noteTools(sql: SqlStorage) {
  const sources = new Map<string, { id: number; passages: Passage[] }>();
  let remaining = 6;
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
      const { repo, path, revision, text } = row;
      const encoded = path.split("/").map(encodeURIComponent).join("/").replaceAll("(", "%28").replaceAll(")", "%29");
      const url = `https://github.com/${repo}/blob/${revision}/${encoded}`;
      const source = reference(url);
      if (!source) continue;
      source.passages.push(row);
      results.push({ source: source.id, repo, path, text });
    }
    return results;
  }

  const tools = {
    search_notes: tool({
      description: "Find notes matching all keywords across repositories. Returns numbered excerpts.",
      inputSchema: jsonSchema<{ query: string }>({
        type: "object", properties: { query: { type: "string", maxLength: 160 } }, required: ["query"],
      }),
      /** Quote individual words so user punctuation cannot become FTS syntax. */
      async execute(input) {
        if (remaining-- <= 0) return "Lookup limit reached.";
        if (typeof input?.query !== "string" || input.query.length > 160) return "Invalid keywords.";
        const words = input.query.match(/[\p{L}\p{N}]+/gu);
        if (!words?.length || words.length > 12) return "Use 1–12 keywords.";
        const match = words.map(word => `"${word}"`).join(" AND ");

        // Rank within each repo first. FTS5 needs a separate MATCH for snippet outside the window.
        return passages(sql.exec<Passage>(`
          WITH hits AS (
            SELECT notes.rowid AS id, registration, rank AS score, row_number() OVER (PARTITION BY repo ORDER BY rank) AS position
            ${current} WHERE notes MATCH ?
            ORDER BY position = 1 DESC, score LIMIT 6
          )
          SELECT repo, path, revision, registration, substr(snippet(notes, 2, '', '', '…', 32), 1, 480) AS text
          FROM hits JOIN notes ON notes.rowid = hits.id WHERE notes MATCH ? ORDER BY position = 1 DESC, score`,
          match, match,
        ).toArray());
      },
    }),
    read_note: tool({
      description: "Read a note by exact repo and path. Optionally center on a literal phrase from the excerpt.",
      inputSchema: jsonSchema<{ repo: string; path: string; phrase?: string }>({
        type: "object", required: ["repo", "path"],
        properties: { repo: { type: "string" }, path: { type: "string" }, phrase: { type: "string" } },
      }),
      /** Slice in SQLite instead of loading a multi-megabyte note into the Worker. */
      async execute(input) {
        if (remaining-- <= 0) return "Lookup limit reached.";
        const { repo, path, phrase = "" } = input ?? {};
        if (typeof repo !== "string" || repo.length > 140 || typeof path !== "string" || path.length > 1300 ||
            typeof phrase !== "string" || phrase.length > 160) return "Invalid note lookup.";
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

  return { tools, sources, reference, cite };
}
