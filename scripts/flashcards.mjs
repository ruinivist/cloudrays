#!/usr/bin/env node
/*
 * Notes root -> local validator / browser preview | remote sync
 * Only sync loads publication code. Reject unknown options before reading notes.
 */
import { enterNotesRoot, localCards } from "./validate.mjs";

const [command, ...args] = process.argv.slice(2);
const usage = "Usage: flashcards validate | preview [sr/path.md] | sync";

try {
  if (command === "validate" && !args.length) {
    enterNotesRoot();
    console.log(`Valid deck: ${localCards().length} cards`);
  } else if (command === "preview" && args.length <= 1) {
    enterNotesRoot();
    const { preview } = await import("./preview.mjs");
    await preview(args[0]);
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
