/*
 * Cloudrays -> installed skill and dependencies -> optional PATH shortcut
 * Only an affirmative response permits a new link. A skipped or unavailable
 * shortcut leaves both executables usable directly from the skill.
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readlinkSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

/** Require an interactive yes before modifying a directory on PATH. */
async function confirm(link) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question(`Create the shortcut at ${link}? [y/N] `);
    return /^(y|yes)$/i.test(answer.trim());
  } finally {
    terminal.close();
  }
}

/** Preserve existing commands, including dangling links and other installations. */
export async function offerShortcut(cli, bin, path, ask = confirm) {
  const link = join(bin, "flashcards");
  const current = lstatSync(link, { throwIfNoEntry: false });
  if (current?.isSymbolicLink() && resolve(bin, readlinkSync(link)) === cli) {
    return `Existing shortcut preserved at ${link}.`;
  }

  const directories = path.split(delimiter);
  if (current || directories.some((dir) => existsSync(join(dir, "flashcards")))) {
    return "An existing flashcards command or path was left unchanged.";
  }
  console.log(
    "Recommended for terminal use: a flashcards shortcut so you can run flashcards preview.",
  );
  if (!directories.includes(bin)) return `Skipped shortcut because ${bin} is outside PATH.`;
  if (!(await ask(link))) return "Skipped shortcut. Use the executable path above.";

  symlinkSync(cli, link);
  return `Created ${link}. Try flashcards --help.`;
}

if (import.meta.main) {
  const skill = join(homedir(), ".agents/skills/flashcards");
  const cli = join(skill, "scripts/flashcards.mjs");
  execFileSync(process.execPath, ["scripts/build-skill.mjs", skill], { stdio: "inherit" });
  execFileSync("npm", ["install", "--prefix", skill], { stdio: "inherit" });

  console.log(
    'Run directly from your notes folder:\n  "$HOME/.agents/skills/flashcards/scripts/flashcards.mjs" preview',
  );
  console.log(
    'For sync, sign in if needed:\n  "$HOME/.agents/skills/flashcards/node_modules/.bin/wrangler" login',
  );
  try {
    const prefix = execFileSync("npm", ["prefix", "-g"], { encoding: "utf8" }).trim();
    console.log(await offerShortcut(cli, join(prefix, "bin"), process.env.PATH));
  } catch (error) {
    console.warn("Skill installed. Could not create the optional shortcut.", error.message);
  }
}
