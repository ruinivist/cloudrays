/*
 * Local-only Worker for testing StudyAgent and DiscordGateway together.
 *
 *   fake socket -> Gateway -> StudyAgent -> real SQLite schedule
 *                                |
 *                         controlled chat -> captured REST posts
 *
 * This entry point runs in its own Wrangler isolate, never in production.
 * Advance the lease clock, not the runtime alarm: delivering a saved job
 * explicitly lets a message arrive after its deadline but before expiry.
 */

import assert from "node:assert/strict";
import { StudyAgent as ProductionAgent } from "../src/index.ts";
export { default } from "../src/index.ts";

const sockets = [];
const posts = [];
const channel = { guildId: "guild", channelId: "study" };
const reconnect = Promise.withResolvers();
const runtimeNow = Date.now;
let now;
Date.now = () => now ?? runtimeNow();

// No Discord traffic leaves this isolate.
globalThis.fetch = async (url, request) => {
  posts.push([url, JSON.parse(request.body).content]);
  return new Response(null);
};

globalThis.WebSocket = class extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  sent = [];
  sequence = 0;

  /** Record every connection, including accidental reconnects on a move. */
  constructor() {
    super();
    sockets.push(this);
    if (sockets.length === 2) reconnect.resolve(this);
  }

  /** Capture outgoing protocol operations. */
  send(data) {
    this.sent.push(JSON.parse(data).op);
  }

  /** Keep the socket available for simulating late events. */
  close() {
    this.readyState = 3;
  }

  /** Deliver a serialized Gateway frame. */
  receive(frame) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
  }

  /** Send a sequenced dispatch. */
  dispatch(t, d) {
    this.receive({ op: 0, t, d, s: ++this.sequence });
  }

  /** Deliver owner text strictly after the channel was opened. */
  message(channelId, content) {
    this.dispatch("MESSAGE_CREATE", {
      type: 0, guild_id: channel.guildId, channel_id: channelId, author: { id: "owner" },
      timestamp: new Date(++now).toISOString(), content,
    });
  }
};

/** Run each scenario in one RPC so pending turns can be released deterministically. */
export class StudyAgent extends ProductionAgent {
  turns = [];
  prompts = [];

  /** Replace Workers AI with a controllable reply. */
  async chat(prompt) {
    this.prompts.push(prompt);
    if (this.pending) {
      this.pending.started.resolve();
      return this.pending.answer.promise;
    }
    return prompt;
  }

  /** Open a real lease and collect its background work for assertions. */
  async startSession() {
    // Workers report epoch zero during module initialization.
    now ??= runtimeNow();
    assert.ok(now > 0);
    this.ctx.waitUntil = (turn) => this.turns.push(turn);
    assert.equal(await this.wakeGateway(channel, "wake"), null);
    const socket = sockets.at(-1);
    socket.receive({ op: 10, d: { heartbeat_interval: 60_000 } });
    assert.equal(socket.sent[0], 2);
    socket.dispatch("READY", { session_id: "session" });
    assert.match(this.gatewayStatus(), /connected in <#study>/);
    return socket;
  }

  /** Check that the SDK holds exactly one expiry for the active session. */
  async expiry() {
    const jobs = await this.listSchedules();
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].callback, "expireGateway");
    return jobs[0];
  }

  /** Move while the old answer is in flight, then exercise both channels. */
  async checkMove() {
    const socket = await this.startSession();
    const started = Promise.withResolvers();
    const answer = Promise.withResolvers();
    this.pending = { started, answer };
    socket.message("study", "pending");
    await started.promise;
    const old = await this.expiry();

    assert.equal(await this.wakeGateway({ ...channel, channelId: "next" }, "move"), null);
    assert.equal(sockets.length, 1);
    assert.equal(socket.readyState, 1);
    assert.notEqual((await this.expiry()).payload, old.payload);
    answer.resolve("stale");
    await Promise.all(this.turns);
    assert.deepEqual(posts, []);

    this.pending = undefined;
    socket.message("study", "ignored");
    socket.message("next", "current");
    await Promise.all(this.turns);
    assert.deepEqual(this.prompts, ["pending", "current"]);
    assert.deepEqual(posts, [["https://discord.com/api/v10/channels/next/messages", "current"]]);

    await this.sleepGateway("sleep");
    assert.equal(socket.readyState, 3);
    assert.deepEqual(await this.listSchedules(), []);
    socket.message("next", "asleep");
    assert.match(this.gatewayStatus(), /asleep/);
    assert.equal(this.turns.length, 2);
  }

  /** Race a late owner message against the old job, then expire and re-wake. */
  async checkExpiry() {
    const socket = await this.startSession();
    const first = await this.expiry();
    assert.equal(first.time, Math.ceil((now + 600_000) / 1000));

    now = first.time * 1000 + 1;
    socket.message("study", "still here");
    await this.expireGateway(first.payload);
    await Promise.all(this.turns);
    const refreshed = await this.expiry();
    assert.equal(refreshed.payload, first.payload);
    assert.equal(refreshed.time, Math.ceil((now + 600_000) / 1000));
    assert.match(this.gatewayStatus(), /connected in <#study>/);
    assert.deepEqual(posts, [["https://discord.com/api/v10/channels/study/messages", "still here"]]);

    now = refreshed.time * 1000;
    await this.expireGateway(refreshed.payload);
    assert.equal(socket.readyState, 3);
    assert.deepEqual(await this.listSchedules(), []);
    socket.message("study", "too late");
    assert.equal(this.turns.length, 1);
    assert.match(this.gatewayStatus(), /asleep/);

    const fresh = await this.startSession();
    assert.notEqual(fresh, socket);
    now = (await this.expiry()).time * 1000;
    await this.expireGateway(first.payload);
    assert.match(this.gatewayStatus(), /connected in <#study>/);
    await this.sleepGateway("cleanup");
  }

  /** Let the real reconnect timer fire and resume the existing lease. */
  async checkResume() {
    const socket = await this.startSession();
    const first = await this.expiry();
    const before = this.gatewayStatus();
    now += 120_000;
    socket.receive({ op: 7 });
    assert.match(this.gatewayStatus(), /reconnecting in <#study>/);

    const resumed = await reconnect.promise;
    resumed.receive({ op: 10, d: { heartbeat_interval: 60_000 } });
    assert.equal(resumed.sent[0], 6);
    resumed.dispatch("RESUMED", {});
    // Neither the in-memory cutoff nor the persisted job should move.
    assert.equal(this.gatewayStatus(), before);
    const resumedJob = await this.expiry();
    assert.equal(resumedJob.time, first.time);
    assert.equal(resumedJob.payload, first.payload);

    socket.message("study", "stale");
    resumed.message("study", "back");
    await Promise.all(this.turns);
    assert.deepEqual(this.prompts, ["back"]);
    assert.deepEqual(posts, [["https://discord.com/api/v10/channels/study/messages", "back"]]);
    await this.sleepGateway("cleanup");
  }
}
