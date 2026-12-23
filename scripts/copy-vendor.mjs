/*
 * Installed packages -> study or preview vendor directory.
 * Copy only the offline renderer, styles and fonts shared by both clients.
 */
import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { join } from "node:path";

/** Preserve the browser asset names referenced by both HTML entry points. */
export function copyVendor(vendor) {
  mkdirSync(vendor, { recursive: true });
  copyFileSync("node_modules/markdown-it/dist/browser/markdown-it.umd.min.js", join(vendor, "markdown-it.min.js"));
  for (const file of ["katex.min.js", "katex.min.css", "fonts"]) {
    cpSync(join("node_modules/katex/dist", file), join(vendor, file), { recursive: true });
  }
}

if (import.meta.main) copyVendor(process.argv[2]);
