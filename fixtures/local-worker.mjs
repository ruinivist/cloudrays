/*
 * Fixture entry + fake variables -> fresh Wrangler isolate -> migrated local D1.
 * Keep real project credentials outside the fixture root and omit remote services.
 */
import { createTestHarness, experimental_readRawConfig } from "wrangler";

/** Start a local scenario with access to both HTTP and the agent binding. */
export async function localWorker(t, main, vars) {
  const { ai, otlp, ...config } = experimental_readRawConfig({ config: "./wrangler.jsonc" }).rawConfig;
  config.main = main;
  config.vars = vars;
  config.d1_databases = config.d1_databases.map(db => ({ ...db, remote: false, migrations_dir: "../migrations" }));

  const server = createTestHarness({ root: "./fixtures", workers: [{ config }] });
  t.after(() => server.close());
  await server.listen();
  await server.getWorker().applyD1Migrations("STUDY_DB");
  return server;
}
