/*
 * Notes checkout -> regular mirrors and matching sources -> offline validator.
 * Discover the Git worktree root or keep the launch directory.
 * Never follow links outside the checkout or load Wrangler.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { validateDeck } from "../src/study/markdown.ts";

const localRepository = "local/notes";

/** Resolve the notes root once per local command, including linked worktrees. */
export function enterNotesRoot() {
  const git = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
  });
  if (git.status === 0) process.chdir(git.stdout.replace(/\r?\n$/, ""));
}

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

/** Validate all mirrors before narrowing the preview to a single note. */
export function localCards(mirror) {
  const files = new Map();
  const root = lstatSync("sr", { throwIfNoEntry: false });
  if (root && !root.isDirectory()) throw new Error("sr:1: expected mirror directory");
  if (root) collect("sr", files);

  const cards = checked(localRepository, files);
  if (mirror === undefined) return cards;
  if (!mirror.startsWith("sr/") || !files.has(mirror)) throw new Error(`Unknown mirror: ${mirror}`);
  return cards.filter(card => mirrorPath(card) === mirror);
}

/** Reverse the parser's encoded note path without including heading anchors. */
export function mirrorPath(card) {
  return "sr/" + decodeURIComponent(new URL(card.source).pathname.slice(`/${localRepository}/blob/main/`.length));
}

/** Run the same offline validation from either command entry point. */
export function validate() {
  enterNotesRoot();
  console.log(`Valid deck: ${localCards().length} cards`);
}

if (import.meta.main) {
  try {
    validate();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
