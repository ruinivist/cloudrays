/*
 * Notes checkout -> regular card files -> offline validator.
 * Discover the Git worktree root or keep the launch directory.
 * Never follow links outside the checkout or load Wrangler.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { validateDeck } from "../src/study/markdown.ts";

/** Resolve the notes root once per local command, including linked worktrees. */
export function enterNotesRoot() {
  const git = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (git.status === 0) process.chdir(git.stdout.replace(/\r?\n$/, ""));
}

/** Decode strictly: replacement characters would silently alter a prompt. */
export function decode(bytes) {
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/** Reject malformed snapshots before the caller opens a database connection. */
export function checked(repository, files, paths) {
  const { cards, errors } = validateDeck(repository, files, paths);
  if (errors.length) throw new Error(errors.join("\n"));
  return cards;
}

/** Read only card files under sr/ without following links. */
function collect(dir, files) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) collect(path, files);
    else if (!entry.isFile()) throw new Error(`${path}:1: expected regular file`);
    else if (/\.md$/i.test(path)) {
      files.set(path, decode(readFileSync(path)));
    }
  }
}

/** Validate all mirrors before narrowing the preview to a single note. */
export function localCards(mirror) {
  const files = new Map();
  const root = lstatSync("sr", { throwIfNoEntry: false });
  if (root && !root.isDirectory()) throw new Error("sr:1: expected mirror directory");
  if (root) collect("sr", files);

  const cards = checked("local/notes", files);
  if (mirror === undefined) return cards;
  if (!mirror.startsWith("sr/") || !files.has(mirror)) throw new Error(`Unknown mirror: ${mirror}`);
  return cards.filter((card) => card.path === mirror.slice(3));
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
