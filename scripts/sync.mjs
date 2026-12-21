/*
 * GitHub origin/main -> pinned tree -> validated deck -> Wrangler remote D1.
 * Fetch failures never fall back to cached refs. Only read blobs by object ID;
 * no checkout, credentials or Discord registration belongs in the skill.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { preview, publish } from "../src/study/publish.ts";
import { checked, decode } from "./validate.mjs";

/** Pin one complete fetched main, ignoring local branches and replacement objects. */
export function snapshot(cwd) {
  const git = (...args) => execFileSync("git", ["--no-replace-objects", ...args], {
    cwd, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
  });
  const origin = decode(git("config", "--get", "remote.origin.url")).trim();
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(origin);
  if (!match) throw new Error("Expected a GitHub owner/repository origin");
  const repository = match[1].toLowerCase();
  // FETCH_HEAD is shared with unrelated fetches. Pin the advertised main instead.
  const refs = decode(git("ls-remote", "--exit-code", "origin", "refs/heads/main"));
  const sha = refs.split("\n").find(row => row.endsWith("\trefs/heads/main"))?.split("\t")[0];
  if (!sha || !/^[a-f0-9]{40}$/.test(sha)) throw new Error("Invalid pushed revision");
  git("fetch", "--no-write-fetch-head", "--no-tags", "--no-recurse-submodules", "origin", sha);
  if (decode(git("rev-parse", "HEAD")).trim() !== sha || git("status", "--porcelain", "--untracked-files=all").length) {
    console.warn("Local checkout differs from pushed main; local changes are excluded.");
  }

  const tree = new Map();
  for (const entry of decode(git("ls-tree", "--full-tree", "-rz", sha)).split("\0")) {
    if (!entry) continue;
    const [header, ...parts] = entry.split("\t");
    const path = parts.join("\t");
    const [mode, type, id] = header.split(" ");
    if (!path || !id) throw new Error("Incomplete Git tree");
    if (path === "sr" || path.startsWith("sr/") && (type !== "blob" || mode === "120000")) {
      throw new Error(`${path}:1: expected regular mirrors`);
    }
    if (type === "blob" && mode !== "120000") tree.set(path, id);
  }
  const files = new Map();
  for (const path of tree.keys()) {
    if (!path.startsWith("sr/") || !/\.md$/i.test(path)) continue;
    for (const file of [path, path.slice(3)]) {
      if (tree.has(file)) files.set(file, decode(git("cat-file", "blob", tree.get(file))));
    }
  }
  return { repository, sha, cards: checked(repository, files) };
}

/** Keep only a digest outside the checkout, never an extra copy of private notes. */
export function receipt(target, plan, directory, approval) {
  const digest = createHash("sha256").update(JSON.stringify([target, plan])).digest("hex");
  const file = join(directory, `${target.database_id}-${encodeURIComponent(plan.repository)}.receipt`);
  if (approval === undefined) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    writeFileSync(file, digest, { mode: 0o600 });
    return digest;
  }
  if (approval !== digest || readFileSync(file, "utf8") !== digest) {
    throw new Error("Missing or stale approval; review a new diff");
  }
}

/** Resolve the target beside the installed script, not from the notes repo. */
async function main([command, ...args]) {
  if (!(command === "diff" && !args.length || command === "apply" && args.length === 1 && /^[a-f0-9]{64}$/.test(args[0]))) {
    throw new Error("Usage: sync.mjs diff | apply <approved-receipt>");
  }
  const { repository, sha, cards } = snapshot(process.cwd());
  const configPath = fileURLToPath(new URL("./wrangler.json", import.meta.url));
  const [target] = JSON.parse(readFileSync(configPath, "utf8")).d1_databases;
  if (target.remote !== true || !target.database_id) throw new Error("Expected a remote study database");
  // Keep Wrangler account and runtime caches out of the notes checkout.
  process.chdir(import.meta.dirname);
  const { getPlatformProxy } = await import("wrangler");
  const proxy = await getPlatformProxy({ configPath, persist: false, envFiles: [], remoteBindings: true });
  try {
    const plan = await preview(proxy.env.STUDY_DB, repository, sha, cards);
    const directory = join(homedir(), ".cloudrays", "previews");
    if (command === "apply") {
      receipt(target, plan, directory, args[0]);
      await publish(proxy.env.STUDY_DB, plan);
      console.log("Published", repository, sha, "to", target.database_name);
      return;
    }
    console.log(target.database_name, target.database_id, repository, sha, "previous:", plan.previous, "generation:", plan.generation);
    for (const { action, card } of plan.changes) console.log(action, card.slug);
    if (!plan.changes.length) console.log("No card changes.");
    console.log("Receipt for owner approval:", receipt(target, plan, directory));
  } finally {
    await proxy.dispose();
  }
}

if (import.meta.main) main(process.argv.slice(2)).catch(error => {
  console.error(error.cmd ? "Cannot read complete pushed main from Git." : error.message);
  process.exitCode = 1;
});
