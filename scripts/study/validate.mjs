/*
 * Notes checkout -> regular mirrors and matching sources -> offline validator.
 * Run at the notes root. Never follow links outside the checkout or load Wrangler.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { validateDeck } from "../../src/study/markdown.ts";

/** Decode strictly: replacement characters would silently alter a prompt. */
export function decode(bytes) {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** Reject malformed snapshots before the caller opens a database connection. */
export function checked(repository, files) {
  const { cards, errors, warnings } = validateDeck(repository, files);
  for (const warning of warnings) console.warn(warning);
  if (errors.length) throw new Error(errors.join("\n"));
  return cards;
}

/** Walk only mirrors, checking each component of the corresponding note path. */
function collect(dir, files) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) collect(path, files);
    else if (!entry.isFile()) throw new Error(`${path}:1: expected regular file`);
    else if (/\.md$/i.test(path)) {
      files.set(path, decode(readFileSync(path)));
      const note = path.slice(3);
      let prefix = "";
      for (const part of note.split("/")) {
        prefix = prefix ? `${prefix}/${part}` : part;
        const stat = lstatSync(prefix, { throwIfNoEntry: false });
        if (!stat) break;
        if (stat.isSymbolicLink()) throw new Error(`${path}:1: linked source`);
        if (prefix === note && stat.isFile()) files.set(note, decode(readFileSync(note)));
      }
    }
  }
}

if (import.meta.main) {
  try {
    const files = new Map();
    const root = lstatSync("sr", { throwIfNoEntry: false });
    if (root && !root.isDirectory()) throw new Error("sr:1: expected mirror directory");
    if (root) collect("sr", files);
    console.log(`Valid deck: ${checked("local/notes", files).length} cards`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
