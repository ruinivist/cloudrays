/*
 * Workers Builds -> fixed production origin -> check D1 -> deploy
 *
 * Use the button's rewritten config only. A local checkout cannot accidentally
 * deploy the public template. Never upgrade a populated database here.
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { experimental_readRawConfig } from "wrangler";

const config = "wrangler.jsonc";
const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Pin the production hostname without trusting a request or the Access team name. */
export async function productionOrigin(name, env) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = env;
  let subdomain = env.WORKERS_SUBDOMAIN;
  if (!subdomain && account && token) {
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/workers/subdomain`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (response.ok) subdomain = (await response.json()).result?.subdomain;
  }

  if (!name || !label.test(name) || name.includes("--") || !subdomain || !label.test(subdomain)) {
    throw new Error("Check the Worker name and set WORKERS_SUBDOMAIN to the account slug in Build settings.");
  }
  return `https://${name}.${subdomain}.workers.dev`;
}

/** Compare the installed DDL to the fresh baseline, ignoring layout differences. */
function normalize(sql) {
  return sql.trim().replace(/\s+/g, " ");
}

/** Apply only the reviewed baseline to an empty binding and verify it before upload. */
export function initialize(run) {
  const files = readdirSync("migrations").filter(file => file.endsWith(".sql"));
  if (files.length !== 1 || files[0] !== "0001_study.sql") {
    throw new Error("Review new migrations and the backup procedure before deployment.");
  }
  const baseline = readFileSync("migrations/0001_study.sql", "utf8")
    .replace(/^--.*$/gm, "").split(";").map(normalize).filter(Boolean);
  const query = "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT GLOB 'sqlite_*' AND name != '_cf_KV'";

  /** Inspect schema only, without reading any card content. */
  function schema() {
    const [result] = JSON.parse(run(["d1", "execute", "STUDY_DB", "--json", "--command", query]));
    if (!result.success) throw new Error("Cannot inspect STUDY_DB.");
    return result.results.map(row => normalize(row.sql));
  }

  let installed = schema();
  if (!installed.length) {
    run(["d1", "migrations", "apply", "STUDY_DB"]);
    installed = schema();
  }
  if (!baseline.every(sql => installed.includes(sql))) {
    throw new Error("Unexpected STUDY_DB schema. Use a new database or follow the existing database guide.");
  }
}

/** Restrict remote operations to the provisioned Workers Builds checkout. */
async function deploy() {
  const { name, d1_databases } = experimental_readRawConfig({ config }).rawConfig;
  const db = d1_databases.find(entry => entry.binding === "STUDY_DB");
  if (process.env.WORKERS_CI !== "1" || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(db?.database_id)) {
    throw new Error("Use Deploy to Cloudflare with a provisioned STUDY_DB. See docs/study-setup.md for manual deployment.");
  }

  const origin = await productionOrigin(name, process.env);
  console.log("Deploying", origin, "with D1", db.database_name, db.database_id);
  initialize(args => execFileSync("wrangler", [...args, "--config", config, "--remote"], { encoding: "utf8" }));
  execFileSync("wrangler", ["deploy", "--config", config, "--var", `STUDY_ORIGIN:${origin}`], { stdio: "inherit" });
}

if (import.meta.main) await deploy();
