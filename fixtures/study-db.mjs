/* Local harness -> migrated D1 binding. No remote services or persistent state. */
import { createTestHarness, experimental_readRawConfig } from "wrangler";

/** Open an isolated local database with the Worker's schema. */
export async function studyDatabase(t) {
  const { compatibility_date, d1_databases } = experimental_readRawConfig({
    config: "./wrangler.jsonc",
  }).rawConfig;
  const db = d1_databases.find((entry) => entry.binding === "STUDY_DB");
  const config = {
    name: "study-test",
    main: "fixtures/db-worker.mjs",
    compatibility_date,
    d1_databases: [{ ...db, remote: false }],
  };
  const server = createTestHarness({ workers: [{ config }] });
  t.after(() => server.close());
  await server.listen();
  const worker = server.getWorker();
  await worker.applyD1Migrations("STUDY_DB");
  return (await worker.getEnv()).STUDY_DB;
}
