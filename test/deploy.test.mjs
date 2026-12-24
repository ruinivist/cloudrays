/*
 * Button fields -> Wrangler template -> disposable local D1
 * Check the prompt defaults and repeat the baseline with a saved publication.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseEnv } from "node:util";
import { experimental_readRawConfig } from "wrangler";

test("button exposes one public origin and three authentication secrets", () => {
  const config = experimental_readRawConfig({ config: "wrangler.jsonc" }).rawConfig;
  const prompts = Object.keys(parseEnv(readFileSync(".dev.vars.example", "utf8")));
  assert.deepEqual(prompts.sort(), ["ACCESS_AUD", "ACCESS_TEAM", "OWNER_EMAIL"]);
  assert.deepEqual(config.secrets.required.sort(), prompts);
  assert.deepEqual(config.vars, { STUDY_ORIGIN: "https://cloudrays.example.invalid" });
  assert.deepEqual(config.triggers.crons, []);
  assert.equal(config.send_email, undefined);
  assert.equal(config.preview_urls, false);
  assert.equal(config.assets.run_worker_first, true);
});

test("Wrangler skips the applied baseline on redeployment", t => {
  const dir = mkdtempSync(join(tmpdir(), "cloudrays-install-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  /** Force every D1 operation onto temporary local storage. */
  function run(args) {
    return execFileSync("node_modules/.bin/wrangler", [...args, "--config", "wrangler.jsonc", "--local", "--persist-to", dir], {
      encoding: "utf8", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
    });
  }

  /** Execute a local fixture or read back the persisted result. */
  function query(sql) {
    return JSON.parse(run(["d1", "execute", "STUDY_DB", "--json", "--command", sql]))[0].results;
  }

  run(["d1", "migrations", "apply", "STUDY_DB"]);
  assert.deepEqual(query("SELECT * FROM cards"), []);
  query("INSERT INTO publications VALUES ('example/deck', 'abc', 1)");
  run(["d1", "migrations", "apply", "STUDY_DB"]);
  assert.deepEqual(query("SELECT generation FROM publications"), [{ generation: 1 }]);
});
