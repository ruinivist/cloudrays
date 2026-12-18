/*
 * Gateway integration tests in isolated local Workers.
 *
 *   test -> Wrangler RPC -> fixture StudyAgent -> Gateway + SQLite + FSRS
 *
 * The fixture substitutes Discord and AI, not the session or scheduler.
 * Each scenario gets a fresh isolate and a bounded wait for pending work.
 */

import test from "node:test";
import { createTestHarness, experimental_readRawConfig } from "wrangler";
import { getStudyAgent } from "../src/study-agent-binding.ts";

/** Start a local-only Worker with fake credentials and no AI binding. */
async function sessionAgent(t) {
  const { ai, ...config } = experimental_readRawConfig({ config: "./wrangler.jsonc" }).rawConfig;
  config.main = "./session-worker.mjs";
  config.vars = { DISCORD_OWNER_ID: "owner", DISCORD_BOT_TOKEN: "test-token", TAVILY_API_KEY: "fake-search" };
  const server = createTestHarness({ root: "./fixtures", workers: [{ config }] });
  t.after(() => server.close());
  await server.listen();
  return getStudyAgent(await server.getWorker().getEnv());
}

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

test("only confirmed candidates enroll, once and atomically, without resetting reviews", { timeout: 15_000 }, async (t) => {
  await (await sessionAgent(t)).checkEnrollment();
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
