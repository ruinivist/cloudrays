/*
 * Gateway integration tests in isolated local Workers.
 *
 *   test -> Wrangler RPC -> fixture StudyAgent -> Gateway + SQLite + D1 + FSRS
 *
 * The fixture substitutes Discord and AI, not the session or scheduler.
 * Each scenario gets a fresh isolate and a bounded wait for pending work.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { createTestHarness, experimental_readRawConfig } from "wrangler";
import { getStudyAgent } from "../src/study-agent-binding.ts";

/** Start a local-only Worker with fake credentials and no AI binding. */
async function sessionWorker(t, vars = {}) {
  const { ai, otlp, ...config } = experimental_readRawConfig({ config: "./wrangler.jsonc" }).rawConfig;
  config.main = "./session-worker.mjs";
  config.d1_databases[0].migrations_dir = "../migrations";
  config.vars = { DISCORD_OWNER_ID: "owner", DISCORD_BOT_TOKEN: "test-token", TAVILY_API_KEY: "fake-search", ...vars };
  const server = createTestHarness({ root: "./fixtures", workers: [{ config }] });
  t.after(() => server.close());
  await server.listen();
  await server.getWorker().applyD1Migrations("STUDY_DB");
  return server;
}

/** Resolve the production binding in an isolated fixture Worker. */
async function sessionAgent(t) {
  const server = await sessionWorker(t);
  return getStudyAgent(await server.getWorker().getEnv());
}

test("a signed deferred command links its RPC and model failure without exporting credentials", async t => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const owner = "123456789012345678";
  const server = await sessionWorker(t, {
    DISCORD_OWNER_ID: owner,
    DISCORD_PUBLIC_KEY: Buffer.from(await crypto.subtle.exportKey("raw", publicKey)).toString("hex"),
  });
  const body = JSON.stringify({
    type: 2, application_id: owner, context: 1, channel: { id: owner, type: 1 }, user: { id: owner },
    token: "private-webhook", data: { name: "chat", options: [{ name: "prompt", value: "private-prompt" }] },
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await crypto.subtle.sign("Ed25519", privateKey, new TextEncoder().encode(timestamp + body));
  const response = await server.fetch("/interactions", { method: "POST", body, headers: {
    "X-Signature-Timestamp": timestamp, "X-Signature-Ed25519": Buffer.from(signature).toString("hex"),
  } });
  const { ack, edits, spans, rpc } = await response.json();
  assert.equal(ack.type, 5);
  assert.equal(edits, 2);
  assert.equal(rpc.calls, 1);
  assert.equal(spans[0].attributes["cloudrays.outcome"], "delivered");
  assert.deepEqual(spans[0].attributes["cloudrays.rpcs"].map(value => value.split(" ")[0]),
    ["chat", "canDeliverSession", "canDeliverSession", "replyDelivered"]);
  assert.deepEqual(spans[0].attributes["cloudrays.attempts"].map(value => value.split(" ").at(-1)), ["429", "200"]);
  assert.ok(rpc.spans.some(span => span.parentSpanId === spans[0].spanId));
  assert.ok(rpc.spans.some(span => span.name.startsWith("chat ") && span.status.code === 2));
  assert.ok(rpc.spans.every(span => span.traceId === spans[0].traceId));
  assert.match(JSON.stringify(rpc.spans), /private-prompt/);
  assert.doesNotMatch(JSON.stringify([spans, rpc]), /private-webhook|private-signed|https:|test-token/);
});

test("a thrown turn preserves its failed HTTP attempt without the URL or error text", async t => {
  await (await sessionAgent(t)).checkFailedTrace();
});

test("export diagnostics contain only the run, path, SDK codes and HTTP status", async t => {
  await (await sessionAgent(t)).checkExportDiagnostics();
});

test("chat replays the full live transcript without retaining expired or undelivered replies", { timeout: 15_000 }, async t => {
  await (await sessionAgent(t)).checkHistory();
});

test("owner chat searches, reads and cites two current repositories", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkNotes();
});

test("Tavily attempts stop at the monthly free ceiling and reset in UTC", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkSearchBudget();
});

test("opt-in daily jobs survive sleep, deduplicate by date and stop on opt-out", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkReminders();
});

test("temporary practice grades only delivered questions and never writes reviews", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkPractice();
});

test("long-term requests leave cards and reviews unchanged", async t => {
  await (await sessionAgent(t)).checkTemporaryOnly();
});

test("study repeats one unanswered card and selects afresh after sleep", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkQuestions();
});

test("only a current rating commits the FSRS card and review together", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkRatings();
});

test("slash commands refresh the timer without replacing the pending review", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkCommandWake();
});

test("repeat wakes reuse the socket and sleep suppresses pending replies across DM sessions", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkPendingReply();
});

test("a late owner message beats delayed expiry, but only a new wake reopens a closed lease", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkExpiry();
});

test("a Gateway reconnect resumes the same DM without resetting expiry", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkResume();
});

test("authored hints advance without grading and cloze answers share one rating", async t => {
  await (await sessionAgent(t)).checkAuthored();
});
