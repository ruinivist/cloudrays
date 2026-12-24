/*
 * Simulated build settings -> origin lookup -> disposable local Wrangler D1
 * Only local commands run here. Exercise the real migration and repeat install
 * with a saved publication, then check refusal of a legacy schema.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseEnv } from "node:util";
import { experimental_readRawConfig } from "wrangler";
import { initialize, productionOrigin } from "../scripts/deploy.mjs";

test("button asks only for Access and owner secrets", () => {
  const config = experimental_readRawConfig({ config: "wrangler.jsonc" }).rawConfig;
  const prompts = Object.keys(parseEnv(readFileSync(".dev.vars.example", "utf8")));
  assert.deepEqual(prompts.sort(), ["ACCESS_AUD", "ACCESS_TEAM", "OWNER_EMAIL"]);
  assert.deepEqual(config.secrets.required.sort(), prompts);
  assert.deepEqual(config.triggers.crons, []);
  assert.equal(config.send_email, undefined);
  assert.equal(config.preview_urls, false);
  assert.equal(config.assets.run_worker_first, true);
});

test("pin the renamed Worker to its account independently of the team", async t => {
  const env = { CLOUDFLARE_ACCOUNT_ID: "account", CLOUDFLARE_API_TOKEN: "test" };
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://api.cloudflare.com/client/v4/accounts/account/workers/subdomain");
    assert.equal(options.headers.Authorization, "Bearer test");
    return Response.json({ result: { subdomain: "my-account" } });
  });

  const expected = "https://my-cards.my-account.workers.dev";
  assert.equal(await productionOrigin("my-cards", env), expected);
  assert.equal(await productionOrigin("my-cards", { WORKERS_SUBDOMAIN: "my-account" }), expected);
  await assert.rejects(productionOrigin("my-cards", {}), /WORKERS_SUBDOMAIN/);
  await assert.rejects(productionOrigin("my-cards", { WORKERS_SUBDOMAIN: "host.example/path" }));
});

test("initialize once, preserve data and refuse incompatible databases", t => {
  const dir = mkdtempSync(join(tmpdir(), "cloudrays-install-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let migrations = 0;

  /** Force every D1 operation onto temporary local storage. */
  function run(args) {
    if (args.includes("migrations")) migrations++;
    return execFileSync("node_modules/.bin/wrangler", [...args, "--config", "wrangler.jsonc", "--local", "--persist-to", dir], {
      encoding: "utf8", env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
    });
  }

  /** Execute a local fixture or read back the persisted result. */
  function query(sql) {
    return JSON.parse(run(["d1", "execute", "STUDY_DB", "--json", "--command", sql]))[0].results;
  }

  initialize(run);
  assert.deepEqual(query("SELECT * FROM cards"), []);
  query("INSERT INTO publications VALUES ('example/deck', 'abc', 1)");
  initialize(run);
  assert.deepEqual(query("SELECT generation FROM publications"), [{ generation: 1 }]);

  query("ALTER TABLE cards RENAME COLUMN path TO old_path");
  assert.throws(() => initialize(run), /Unexpected STUDY_DB/);
  assert.equal(migrations, 1);
});
