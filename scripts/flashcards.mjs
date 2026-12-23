#!/usr/bin/env node
/*
 * Notes root -> validation / preview / sync | skill root -> browser study
 * Only sync loads publication code. Reject unknown options before reading notes.
 */
import { spawnSync } from "node:child_process";
import { enterNotesRoot, validate } from "./validate.mjs";

const [command, ...args] = process.argv.slice(2);
const usage = "Usage: flashcards validate | preview [sr/path.md] | study | sync";

try {
  if (command === "validate" && !args.length) {
    validate();
  } else if (command === "preview" && args.length <= 1) {
    enterNotesRoot();
    const { preview } = await import("./preview.mjs");
    await preview(args[0]);
  } else if (command === "study" && !args.length) {
    console.log("Study at http://127.0.0.1:8787/ — ratings update the live Discord schedule.");
    const result = spawnSync(process.execPath, [
      "node_modules/wrangler/bin/wrangler.js", "dev", "--config", "wrangler.study.jsonc",
      "--ip", "127.0.0.1", "--port", "8787",
    ], {
      cwd: new URL("../", import.meta.url), stdio: "inherit",
      env: { ...process.env, X_LOCAL_EXPLORER: "false", CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV: "false" },
    });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } else if (command === "sync") {
    const { sync } = await import("./sync.mjs");
    await sync(args);
  } else if (command === "--help" && !args.length) {
    console.log(usage);
  } else {
    throw new Error(usage);
  }
} catch (error) {
  console.error(error.cmd ? "Cannot read the local Git snapshot. Check HEAD and the GitHub origin." : error.message);
  process.exitCode = 1;
}
