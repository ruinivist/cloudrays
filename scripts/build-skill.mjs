/*
 * Explicit source allowlist -> standalone skill directory -> notes checkout.
 * Ship only the D1 target, not Worker secrets, local state or other bindings.
 * Node runs the shared type-strippable modules without a separate compiler.
 */
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { experimental_readRawConfig } from "wrangler";
import { copyVendor } from "./copy-vendor.mjs";
import pkg from "../package.json" with { type: "json" };

const output = process.argv[2] ?? "dist/flashcards";
const { compatibility_date, d1_databases } = experimental_readRawConfig({ config: "wrangler.study.jsonc" }).rawConfig;
const { binding, database_name, database_id } = d1_databases.find(db => db.binding === "STUDY_DB");
for (const file of ["docs/card-format.md", "scripts/validate.mjs", "scripts/sync.mjs",
  "scripts/flashcards.mjs", "scripts/preview.mjs", "browser/preview.html", "browser/preview.css", "browser/preview.js",
  "browser/render.js", "browser/study.css", "browser/index.html", "browser/study.js",
  "wrangler.study.jsonc", "src/local-study.ts", "src/study-http.ts", "src/study/queue.ts", "src/study/review.ts",
  "src/study/markdown.ts", "src/study/publish.ts"]) {
  const dest = join(output, file);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(file, dest);
}
// Keep preview independent of the study Worker and the installed Wrangler.
copyVendor(join(output, "browser/vendor"));

copyFileSync("skills/flashcards/SKILL.md", join(output, "SKILL.md"));
writeFileSync(join(output, "scripts/wrangler.json"), JSON.stringify({
  name: "cloudrays-study-sync", compatibility_date,
  d1_databases: [{ binding, database_name, database_id, remote: true }],
}, null, 2));
writeFileSync(join(output, "package.json"), JSON.stringify({
  private: true, type: "module", engines: pkg.engines, dependencies: {
    wrangler: pkg.devDependencies.wrangler, "ts-fsrs": pkg.dependencies["ts-fsrs"],
  },
}, null, 2));
