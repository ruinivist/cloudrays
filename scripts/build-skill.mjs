/*
 * Explicit source allowlist -> standalone skill directory -> notes checkout.
 * Ship only the D1 target, not Worker secrets, local state or other bindings.
 * Node runs the shared type-strippable modules without a separate compiler.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { experimental_readRawConfig } from "wrangler";
import pkg from "../package.json" with { type: "json" };

const output = process.argv[2] ?? "dist/flashcards";
const { compatibility_date, d1_databases } = experimental_readRawConfig({
  config: "wrangler.jsonc",
}).rawConfig;
const { binding, database_name, database_id } = d1_databases.find(
  (db) => db.binding === "STUDY_DB",
);

// Retire the live review files left by earlier installations.
if (
  existsSync(join(output, "scripts/wrangler.json")) &&
  existsSync(join(output, "wrangler.study.jsonc"))
) {
  for (const file of [
    "wrangler.study.jsonc",
    "src/local-study.ts",
    "src/study-http.ts",
    "src/study/queue.ts",
    "src/study/review.ts",
    "dist/study",
  ]) {
    rmSync(join(output, file), { recursive: true, force: true });
  }
}

for (const file of [
  "docs/card-format.md",
  "scripts/validate.mjs",
  "scripts/sync.mjs",
  "scripts/flashcards.mjs",
  "scripts/preview.mjs",
  "src/study/markdown.ts",
  "src/study/publish.ts",
]) {
  const dest = join(output, file);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(file, dest);
}
cpSync("dist/preview", join(output, "dist/preview"), { recursive: true });

copyFileSync("skills/flashcards/SKILL.md", join(output, "SKILL.md"));
writeFileSync(
  join(output, "scripts/wrangler.json"),
  JSON.stringify(
    {
      name: "cloudrays-study-sync",
      compatibility_date,
      d1_databases: [{ binding, database_name, database_id, remote: true }],
    },
    null,
    2,
  ),
);
writeFileSync(
  join(output, "package.json"),
  JSON.stringify(
    {
      private: true,
      type: "module",
      engines: pkg.engines,
      dependencies: {
        wrangler: pkg.devDependencies.wrangler,
      },
    },
    null,
    2,
  ),
);
