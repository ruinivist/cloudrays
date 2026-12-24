/*
 * Local HEAD -> pinned tree -> validated deck -> Wrangler remote D1.
 * Diff -> interactive approval -> recheck HEAD -> generation-guarded write.
 * Read only local objects. The GitHub origin identifies the repository;
 * keep checkouts and credentials outside the skill.
 */
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { applyPublication, planPublication } from "../src/study/publish.ts";
import { checked, decode } from "./validate.mjs";

/** Keep Git in the original checkout even after Wrangler changes the working directory. */
function gitAt(cwd) {
  return (...args) =>
    execFileSync("git", ["--no-replace-objects", ...args], {
      cwd,
      env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 64 * 1024 * 1024,
    });
}

/** Identify the deck from local Git configuration and pin the checked-out commit. */
function localHead(git) {
  const origin = decode(git("config", "--get", "remote.origin.url")).trim();
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
      origin,
    );
  if (!match) throw new Error("Expected a GitHub owner/repository origin");
  const repository = match[1].toLowerCase();
  const sha = decode(git("rev-parse", "--verify", "HEAD^{commit}")).trim();
  return { repository, sha };
}

/** Read the complete committed tree, regardless of branch or working directory. */
export function snapshot(cwd) {
  const git = gitAt(cwd);
  // Porcelain v1 quotes embedded newlines and keeps both sides of a rename on one line.
  const status = git("status", "--porcelain=v1", "--renames", "--untracked-files=all");
  const count = status.toString().split("\n").length - 1;
  if (count) {
    const message =
      count === 1
        ? "1 uncommitted change is excluded. Commit it to include it."
        : `${count} uncommitted changes are excluded. Commit them to include them.`;
    console.warn(message);
  }

  const { repository, sha } = localHead(git);
  const branch = decode(git("rev-parse", "--abbrev-ref", "HEAD")).trim();
  const tree = new Map();
  for (const entry of decode(git("ls-tree", "--full-tree", "-rz", sha)).split("\0")) {
    if (!entry) continue;
    const [header, ...parts] = entry.split("\t");
    const path = parts.join("\t");
    const [mode, type, id] = header.split(" ");
    if (!path || !id) throw new Error("Incomplete Git tree");
    if (path === "sr" || (path.startsWith("sr/") && (type !== "blob" || mode === "120000"))) {
      throw new Error(`${path}:1: expected regular mirrors`);
    }
    if (type === "blob" && mode !== "120000") tree.set(path, id);
  }
  const files = new Map();
  for (const path of tree.keys()) {
    if (!path.startsWith("sr/") || !/\.md$/i.test(path)) continue;
    files.set(path, decode(git("cat-file", "blob", tree.get(path))));
  }
  return { repository, sha, branch, cards: checked(repository, files, tree) };
}

/** Accept a single terminal response. EOF, interruption and pipes cannot approve. */
async function confirm() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log("Run flashcards sync in an interactive terminal to publish.");
    return false;
  }

  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    terminal.setPrompt("Apply these changes? [y/N] ");
    terminal.prompt();
    for await (const line of terminal) return /^(y|yes)$/i.test(line.trim());
    return false;
  } finally {
    terminal.close();
  }
}

/** Keep the approved plan in memory and guard against concurrent Git and D1 changes. */
export async function reviewChanges(db, target, cwd, deck, ask = confirm) {
  const { repository, sha, cards } = deck;
  const plan = await planPublication(db, repository, sha, cards);
  console.log("Database:", target.database_name, target.database_id);
  console.log(
    "Repository:",
    repository,
    "Branch:",
    deck.branch === "HEAD" ? "(detached)" : deck.branch,
  );
  console.log("Local HEAD:", sha);
  console.log("Previous:", plan.previous ?? "none", "Generation:", plan.generation);
  if (!plan.changes.length) {
    console.log("No card changes.");
    return;
  }

  for (const { action, card } of plan.changes) console.log(action, card.slug);
  if (!cards.length)
    console.warn("Empty committed deck. All active cards in this repository will be suspended.");
  if (!(await ask())) {
    console.log("No changes applied.");
    return;
  }

  const current = localHead(gitAt(cwd));
  if (current.repository !== repository || current.sha !== sha) {
    throw new Error(
      "Local HEAD or repository changed. Run flashcards sync again to review the new revision.",
    );
  }
  await applyPublication(db, plan);
  console.log("Published", repository, sha, "to", target.database_name);
}

/** Resolve the target beside the installed script, not from the notes repo. */
export async function sync(args) {
  if (args.length) throw new Error("Usage: flashcards sync");
  const cwd = process.cwd();
  const deck = snapshot(cwd);
  const configPath = fileURLToPath(new URL("./wrangler.json", import.meta.url));
  const [target] = JSON.parse(readFileSync(configPath, "utf8")).d1_databases;
  if (
    target.remote !== true ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(target.database_id)
  ) {
    throw new Error(
      "Configure STUDY_DB in the hosted Wrangler config and rebuild the skill before syncing.",
    );
  }
  // Keep Wrangler account and runtime caches out of the notes checkout.
  process.chdir(import.meta.dirname);
  const { getPlatformProxy } = await import("wrangler");
  const proxy = await getPlatformProxy({
    configPath,
    persist: false,
    envFiles: [],
    remoteBindings: true,
  });
  try {
    await reviewChanges(proxy.env.STUDY_DB, target, cwd, deck);
  } finally {
    await proxy.dispose();
  }
}

if (import.meta.main) {
  console.error("Use flashcards sync");
  process.exitCode = 1;
}
