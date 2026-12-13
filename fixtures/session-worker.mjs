/*
 * Local-only Worker for testing StudyAgent and DiscordGateway together.
 *
 *   fake socket -> Gateway -> StudyAgent -> real SQLite schedule
 *                                |
 *                 controlled chat or AI tools -> captured REST posts
 *   test-only cards -> owner answer -> captured buttons -> SQLite review
 *
 * This entry point runs in its own Wrangler isolate, never in production.
 * Advance the lease clock, not the runtime alarm: delivering a saved job
 * explicitly lets a message arrive after its deadline but before expiry.
 */

import assert from "node:assert/strict";
import { createEmptyCard, fsrs, Rating } from "ts-fsrs";
import { StudyAgent as ProductionAgent } from "../src/index.ts";
export { default } from "../src/index.ts";

const sockets = [];
const posts = [];
const buttons = [];
const channel = { guildId: "guild", channelId: "study" };
const reconnect = Promise.withResolvers();
const runtimeNow = Date.now;
let now;
Date.now = () => now ?? runtimeNow();

// No Discord traffic leaves this isolate.
globalThis.fetch = async (url, request) => {
  const { content, components } = JSON.parse(request.body);
  posts.push([url, content]);
  if (components) buttons.push(components[0].components);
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

  /** Deliver fresh owner text or replay it with its original creation time. */
  message(channelId, content, writtenAt = ++now) {
    this.dispatch("MESSAGE_CREATE", {
      type: 0, guild_id: channel.guildId, channel_id: channelId, author: { id: "owner" },
      timestamp: new Date(writtenAt).toISOString(), content,
    });
  }
};

/** Run each scenario in one RPC so pending turns can be released deterministically. */
export class StudyAgent extends ProductionAgent {
  turns = [];
  prompts = [];

  /** Replace Workers AI with a controllable reply. */
  async chat(prompt, runId) {
    if (this.env.LLM) return super.chat(prompt, runId);
    this.prompts.push(prompt);
    if (this.pending) {
      this.pending.started.resolve();
      return this.pending.answer.promise;
    }
    return prompt;
  }

  /** Exercise the actual AI adapter and SQLite tools through a Gateway message. */
  async checkNotes() {
    const socket = await this.startSession();
    const sql = this.ctx.storage.sql;
    const path = "TCP #1 (intro).md";
    for (const name of ["a", "b", "c"]) {
      const repo = `${name}/notes`;
      const revision = name.repeat(40);
      if (name !== "c") sql.exec("INSERT INTO repos VALUES (?, ?, ?, 'ok')", repo, name, revision);
      sql.exec("INSERT INTO notes VALUES (?, ?, ?, ?)", repo, path,
        "padding ".repeat(name === "b" ? 900 : 500) + `congestion ${name} ` + "detail ".repeat(70) + `evidence-${name}`, revision);
    }

    // Six higher-ranked matches in A must not hide B's only match.
    for (let i = 0; i < 5; i++) {
      sql.exec("INSERT INTO notes VALUES ('a/notes', ?, ?, ?)", `extra-${i}.md`,
        "padding ".repeat(700) + "congestion", "a".repeat(40));
    }

    // Only the binding is simulated. Record inputs outside the adapter's error handling.
    const requests = [];
    this.env.LLM = {
      /** Ask for a search, then parallel reads, then a final answer. */
      async run(_, request) {
        requests.push(request);
        const calls = requests.length === 1
          ? [["search_notes", { query: 'congestion"*' }]]
          : requests.length === 2
          ? ["a", "b", "c"].map(name => ["read_note", { repo: `${name}/notes`, path, phrase: "congestion" }])
          : [];
        const message = calls.length ? {
          role: "assistant", content: null,
          tool_calls: calls.map(([name, args], i) => ({
            type: "function", id: `call${requests.length}${i}`, function: { name, arguments: JSON.stringify(args) },
          })),
        } : { role: "assistant", content: "Both sources [1] [2]." + " more".repeat(400) };
        return Response.json({ choices: [{ index: 0, message, finish_reason: calls.length ? "tool_calls" : "stop" }] });
      },
    };
    socket.message("study", "Compare my notes on congestion.");
    await Promise.all(this.turns);
    assert.equal(requests.length, 3);
    const search = JSON.stringify(requests[1].messages);
    assert.match(search, /congestion a/);
    assert.match(search, /congestion b/);
    assert.doesNotMatch(search, /congestion c|evidence-/);
    const reads = JSON.stringify(requests[2].messages);
    assert.match(reads, /evidence-a/);
    assert.match(reads, /evidence-b/);
    assert.doesNotMatch(reads, /evidence-c/);
    const reply = posts.at(-1)[1];
    assert.ok(reply.startsWith("Both sources") && reply.length <= 2000, reply.slice(0, 100));
    for (const name of ["a", "b"]) {
      assert.ok(reply.includes(`https://github.com/${name}/notes/blob/${name.repeat(40)}/TCP%20%231%20%28intro%29.md>)`), reply.slice(-320));
    }
    assert.equal(reply.match(/https:/g).length, 6);
    await this.sleepGateway("cleanup");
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

  /** Insert cards only in the isolated test Worker, never via a Discord action. */
  seed(id, due = now) {
    this.ctx.storage.sql.exec(
      "INSERT INTO cards (id, source, prompt, answer, due) VALUES (?, 'test.md', ?, 'Paris', ?)",
      id, `Question ${id}?`, due,
    );
  }

  /** Repeating and abandoning a question must never count as practice. */
  async checkQuestions() {
    const socket = await this.startSession();
    const sql = this.ctx.storage.sql;
    this.seed("future", now + 60_000);
    assert.match(await this.study(channel, "empty"), /No cards are due/);

    const due = now;
    this.seed("one");
    const first = await this.study(channel, "first");
    assert.match(first, /Question one/);
    this.seed("older", now - 1);
    assert.equal(await this.study(channel, "again"), first);
    await this.sleepGateway("abandon");
    assert.deepEqual(sql.exec("SELECT due, fsrs, pending_id FROM cards WHERE id = 'one'").one(),
      { due, fsrs: null, pending_id: null });
    assert.deepEqual(sql.exec("SELECT * FROM reviews").toArray(), []);

    // A cold /study must not invite an answer before the socket is ready.
    const cold = await this.study(channel, "new");
    assert.match(cold, /Question older/);
    assert.match(cold, /Wait for \/status.*connected/);
    const fresh = await this.startSession();
    assert.doesNotMatch(await this.study(channel, "ready"), /Wait for/);
    socket.message("study", "stale");
    fresh.message("study", "Lyon");
    fresh.message("study", "ordinary chat");
    await Promise.all(this.turns);
    assert.deepEqual(this.prompts, ["ordinary chat"]);
    assert.equal(buttons.length, 1);
    assert.deepEqual(buttons[0].map(({ label }) => label), ["Again", "Hard", "Good", "Easy"]);
    assert.ok(posts.some(([, content]) => content.includes("Compare") && content.includes("Paris")));
    assert.deepEqual(sql.exec("SELECT * FROM reviews").toArray(), []);
    await this.sleepGateway("cleanup");
  }

  /** Check superseded IDs, version changes, rollback and repeated FSRS practice. */
  async checkRatings() {
    const socket = await this.startSession();
    const sql = this.ctx.storage.sql;
    const due = now;
    this.seed("one");

    /** Return the UUID actually delivered to Discord. */
    const answer = async () => {
      assert.match(await this.study(channel, "question"), /Question one/);
      socket.message("study", "Paris");
      await Promise.all(this.turns);
      assert.match(posts.at(-1)[1], /Exact match/);
      return buttons.at(-1)[2].custom_id.split(":")[1];
    };

    const old = await answer();
    const edited = await answer();
    assert.match(this.rateReview(old, "Again", "superseded"), /out of date/);
    sql.exec("UPDATE cards SET version = version + 1");
    assert.match(this.rateReview(edited, "Hard", "changed"), /out of date/);
    assert.deepEqual(sql.exec("SELECT * FROM reviews").toArray(), []);

    const id = await answer();
    // Force the history write to fail after the card update.
    sql.exec("CREATE TRIGGER fail_review BEFORE INSERT ON reviews BEGIN SELECT RAISE(ABORT, 'test rollback'); END");
    assert.throws(() => this.rateReview(id, "Good", "failed"), /test rollback/);
    sql.exec("DROP TRIGGER fail_review");
    assert.deepEqual(sql.exec("SELECT due, fsrs, pending_id FROM cards").one(), { due, fsrs: null, pending_id: id });

    const scheduler = fsrs();
    const expected = scheduler.next(createEmptyCard(new Date(due)), new Date(now), Rating.Good).card;
    const next = expected.due.getTime();
    const confirmation = this.rateReview(id, "Good", "first");
    assert.match(confirmation, /Good/);
    assert.ok(confirmation.includes(`<t:${Math.ceil(next / 1000)}:f>`));
    assert.match(this.rateReview(id, "Easy", "duplicate"), /already rated/);
    assert.deepEqual(sql.exec("SELECT id, rating, reviewed_at, next_due FROM reviews").one(),
      { id, rating: "Good", reviewed_at: now, next_due: next });
    assert.deepEqual(sql.exec("SELECT due, fsrs FROM cards").one(), { due: next, fsrs: JSON.stringify(expected) });
    assert.match(await this.study(channel, "early"), /No cards are due/);

    // A subsequent rating uses saved FSRS state even after the Gateway sleeps.
    now = next;
    const second = await answer();
    await this.sleepGateway("sleep");
    const repeated = scheduler.next(expected, new Date(now), Rating.Easy).card;
    assert.match(this.rateReview(second, "Easy", "second"), /Easy/);
    assert.match(this.gatewayStatus(), /asleep/);
    assert.equal(sql.exec("SELECT fsrs FROM cards").one().fsrs, JSON.stringify(repeated));
    assert.equal(sql.exec("SELECT * FROM reviews").toArray().length, 2);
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

    const writtenAt = now;
    now += 1_000;
    this.seed("one");
    assert.match(await this.study(channel, "during reconnect"), /Question one/);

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
    resumed.message("study", "back", writtenAt);
    await Promise.all(this.turns);
    assert.deepEqual(this.prompts, ["back"]);
    assert.deepEqual(posts, [["https://discord.com/api/v10/channels/study/messages", "back"]]);
    assert.equal(buttons.length, 0);

    resumed.message("study", "Paris");
    await Promise.all(this.turns);
    assert.equal(buttons.length, 1);
    assert.match(posts.at(-1)[1], /Exact match/);
    await this.sleepGateway("cleanup");
  }
}
