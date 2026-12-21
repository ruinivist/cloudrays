/*
 * Verify GitHub imports with a local Wrangler Worker.
 *
 *   Node -> StudyAgent RPC -> fixture GitHub responses -> real SQLite FTS5
 *
 * Each test isolates its mock manifest and database from the other imports.
 */

import test from "node:test";
import { createTestHarness, experimental_readRawConfig } from "wrangler";
import { getStudyAgent } from "../src/study-agent-binding.ts";

/** Launch the test-only entry with no remote AI binding. */
async function repoAgent(t) {
  const { ai, otlp, ...config } = experimental_readRawConfig({ config: "./wrangler.jsonc" }).rawConfig;
  // Keep the project's real .env outside the fixture's secret lookup.
  config.main = "./repo-worker.mjs";
  config.d1_databases[0].migrations_dir = "../migrations";
  config.vars = { GITHUB_TOKEN: "fake" };
  const server = createTestHarness({ root: "./fixtures", workers: [{ config }] });
  t.after(() => server.close());
  await server.listen();
  await server.getWorker().applyD1Migrations("STUDY_DB");
  return getStudyAgent(await server.getWorker().getEnv());
}

test("manual imports publish complete searchable snapshots without changing cards", { timeout: 15_000 }, async (t) => {
  await (await repoAgent(t)).checkMirror();
});

test("upgrade hides mirrors immediately and refreshes unchanged main once", { timeout: 15_000 }, async t => {
  await (await repoAgent(t)).checkUpgrade();
});

test("removal fences an unfinished sync from a new registration", { timeout: 15_000 }, async (t) => {
  await (await repoAgent(t)).checkRace();
});

test("missing token blocks imports but preserves private note access and removal", { timeout: 15_000 }, async (t) => {
  await (await repoAgent(t)).checkMissingToken();
});

test("two blob batches index 1,000 notes at the size limit", { timeout: 15_000 }, async (t) => {
  await (await repoAgent(t)).checkLargeImport();
});
