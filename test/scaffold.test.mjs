/*
 * Local Worker and SQLite integration test
 *
 *   wrangler.jsonc -- drop AI and OTLP --> local Wrangler harness
 *                                            |
 *                     +----------------------+-------------------+
 *                     |                      |                   |
 *               HTTP requests           two lookups         real chat RPC
 *                     |                      |                   |
 *            404 / PONG / 401           one SQLite store    missing bot token
 *
 * The test starts the real Worker and uses its production Durable Object
 * binding and SQLite migration. It drops remote bindings because the
 * local runtime would otherwise try to connect to Cloudflare. No credentials
 * or remote model calls are needed.
 *
 * The HTTP checks close off unknown routes and run Discord's verifier in
 * the Workers runtime with a test key. Changing the signed bytes must
 * turn a successful PING into a 401.
 *
 * The first agent lookup creates a table and stores a value. The second
 * lookup independently resolves the agent and reads the value back. That
 * catches a lookup that accidentally chooses a different instance. The last
 * checks confirm that missing credentials leave the DM session asleep.
 * The test closes the local harness when it finishes.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createTestHarness, experimental_readRawConfig } from "wrangler";
import { getStudyAgent } from "../src/study-agent-binding.ts";

test("the local Worker verifies Discord signatures and the named agent shares SQLite state", async (t) => {
  // Keep the production storage binding without connecting to Workers AI.
  const { ai, otlp, ...config } = experimental_readRawConfig({ config: "./wrangler.jsonc" }).rawConfig;
  const { privateKey, publicKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  config.vars = {
    ...config.vars,
    DISCORD_PUBLIC_KEY: Buffer.from(await crypto.subtle.exportKey("raw", publicKey)).toString("hex"),
    DISCORD_OWNER_ID: "123456789012345678",
  };

  const server = createTestHarness({ workers: [{ config }] });
  t.after(() => server.close());
  await server.listen();
  await server.getWorker().applyD1Migrations("STUDY_DB");

  // Real HTTP ingress with an untouched and then altered signed body.
  assert.equal((await server.fetch("/")).status, 404);
  for (const route of ["/api/queue", "/api/rate"]) {
    assert.equal((await server.fetch(route, { method: "POST" })).status, 404);
  }
  const body = '{"type":1,"test":"café"}';
  const timestamp = String(Math.floor(Date.now() / 1000));
  const bytes = new TextEncoder().encode(timestamp + body);
  const signature = await crypto.subtle.sign("Ed25519", privateKey, bytes);
  const headers = {
    "X-Signature-Timestamp": timestamp,
    "X-Signature-Ed25519": Buffer.from(signature).toString("hex"),
  };

  const pong = await server.fetch("/interactions", { method: "POST", headers, body });
  assert.equal(pong.status, 200);
  assert.deepEqual(await pong.json(), { type: 1 });

  const tampered = await server.fetch("/interactions", { method: "POST", headers, body: `${body} ` });
  assert.equal(tampered.status, 401);

  const worker = server.getWorker();

  /** Resolve the agent anew before accessing its local SQLite storage. */
  const storage = async () => {
    const agent = getStudyAgent(await worker.getEnv());
    return worker.getDurableObjectStorage("STUDY_AGENT", { name: agent.id.name });
  };
  const first = await storage();
  await first.exec("CREATE TABLE scaffold_check (value INTEGER NOT NULL)");
  await first.exec("INSERT INTO scaffold_check VALUES (42)");
  assert.deepEqual(await (await storage()).exec("SELECT value FROM scaffold_check"), [{ value: 42 }]);

  // Missing bot credentials must stop a wake before model work.
  const agent = getStudyAgent(await worker.getEnv());
  assert.match(await agent.chat("test question", "local-test", "234567890123456789"), /need the Discord bot token/);

  // Inspection and sleep do not open a session or need a bot token.
  assert.match(await agent.gatewayStatus(), /DM session: asleep/);
  assert.match(await agent.sleepGateway("local-test"), /already asleep/);
  assert.match(await agent.gatewayStatus(), /DM session: asleep/);
});
