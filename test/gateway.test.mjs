/*
 * Exercise the Gateway protocol without Discord or real time.
 *
 *   mock WebSocket -> Hello / READY / replay / channel message -> callbacks
 *   fake clock -----> heartbeat and reconnect timers
 *
 * Inspect outgoing frames and verify rejected traffic and stale sockets do
 * not produce callbacks or sends.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { DiscordGateway } from "../src/gateway.ts";

const official = "wss://gateway.discord.gg/?v=10&encoding=json";
const message = {
  type: 0, guild_id: "guild", channel_id: "study", author: { id: "owner" },
  timestamp: "2026-12-12T12:00:01.000Z",
  content: "  Study this  ",
};

/** Set up an isolated socket, clock and callback recorder. */
function setup(t) {
  const sockets = [];
  const prompts = [];
  const failures = [];
  const logs = [];
  let channel = { guildId: "guild", channelId: "study", openedAt: Date.parse("2026-12-12T12:00:00Z") };

  /** Stand in for the native outbound WebSocket without dialing anything. */
  class Socket extends EventTarget {
    static OPEN = 1;
    readyState = Socket.OPEN;
    sent = [];
    closes = [];

    /** Record each connection attempt. */
    constructor(url) {
      super();
      this.url = url;
      sockets.push(this);
    }

    /** Capture a serialized outgoing frame. */
    send(data) {
      this.sent.push(JSON.parse(data));
    }

    /** Record intentional close, then simulate the close event. */
    close(code) {
      this.closes.push(code);
      this.disconnect(code);
    }

    /** Simulate a server or transport close. */
    disconnect(code) {
      this.readyState = 3;
      this.dispatchEvent(new CloseEvent("close", { code }));
    }

    /** Deliver a Gateway frame, including frames queued on stale sockets. */
    receive(frame) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
    }

    /** Deliver a Hello with a predictable heartbeat interval. */
    hello() {
      this.receive({ op: 10, d: { heartbeat_interval: 1_000 } });
    }

    /** Deliver a named dispatch with a sequence number. */
    dispatch(t, s, d) {
      this.receive({ op: 0, t, s, d });
    }

    /** Establish a resumable session. */
    ready(url = "wss://gateway-us-east1.discord.gg/?v=8&encoding=etf") {
      this.dispatch("READY", 1, { session_id: "session", resume_gateway_url: url });
    }
  }

  const nativeWebSocket = globalThis.WebSocket;
  globalThis.WebSocket = Socket;
  t.after(() => { globalThis.WebSocket = nativeWebSocket; });
  t.mock.method(Math, "random", () => 0.5);
  t.mock.method(console, "log", (entry) => logs.push(entry));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const gateway = new DiscordGateway({
    token: "test-token", ownerId: "owner", runId: "run",
    /** Read the current channel without rebuilding the socket. */
    activeChannel: () => channel,
    onMessage: (prompt) => prompts.push(prompt),
    onFailure: () => failures.push(true),
  });
  t.after(() => gateway.stop());
  gateway.start();
  return {
    gateway, sockets, prompts, failures, logs, tick: (ms) => t.mock.timers.tick(ms),
    /** Simulate the Agent choosing a different active channel. */
    moveTo(next) { channel = next; },
  };
}

test("identifies for guild text and heartbeats with jitter, sequences and ACKs", (t) => {
  const { gateway, sockets: [socket], tick } = setup(t);
  assert.equal(gateway.state, "connecting");
  assert.equal(socket.url, official);
  assert.deepEqual(socket.sent, []);
  socket.hello();
  assert.equal(socket.sent[0].op, 2);
  assert.equal(socket.sent[0].d.intents, (1 << 9) | (1 << 15));
  tick(499);
  assert.equal(socket.sent.length, 1);
  tick(1);
  assert.deepEqual(socket.sent.at(-1), { op: 1, d: null });
  socket.receive({ op: 11 });

  socket.ready();
  assert.equal(gateway.state, "connected");
  tick(1_000);
  assert.deepEqual(socket.sent.at(-1), { op: 1, d: 1 });
  socket.receive({ op: 11 });
  socket.dispatch("IGNORED_EVENT", 2, {});
  tick(999);
  socket.receive({ op: 1 });
  assert.deepEqual(socket.sent.at(-1), { op: 1, d: 2 });
  tick(1);
  assert.equal(gateway.state, "connected");
  tick(999);
  assert.equal(gateway.state, "reconnecting");
  assert.deepEqual(socket.closes, [4000]);
});

test("only accepts bounded owner text and replies in the active server channel", (t) => {
  const { sockets: [socket], prompts, logs } = setup(t);
  socket.hello();
  socket.dispatch("MESSAGE_CREATE", 0, message);
  assert.deepEqual(prompts, []);
  socket.ready();
  for (const [i, fields] of [
    { author: { id: "stranger" } },
    { author: { id: "owner", bot: true } },
    { author: { id: "owner", system: true } },
    { channel_id: "another-channel" },
    { guild_id: "another-guild" },
    { guild_id: undefined },
    { webhook_id: "webhook" },
    { type: 1 },
    { content: " \n " },
    { content: "x".repeat(1001) },
    { content: null },
  ].entries()) socket.dispatch("MESSAGE_CREATE", i + 2, { ...message, ...fields });
  socket.dispatch("MESSAGE_UPDATE", 13, message);
  assert.deepEqual(prompts, []);
  socket.dispatch("MESSAGE_CREATE", 14, message);
  socket.dispatch("MESSAGE_CREATE", 15, { ...message, type: 19, content: "A text reply" });
  assert.deepEqual(prompts, ["Study this", "A text reply"]);
  assert.ok(logs.every(({ runId }) => runId === "run"));
  assert.doesNotMatch(JSON.stringify(logs), /test-token|Study this|session/);
});

test("a channel move changes the filter without reopening the Gateway", (t) => {
  const { sockets, prompts, moveTo } = setup(t);
  const [socket] = sockets;
  socket.hello();
  socket.ready();
  socket.dispatch("MESSAGE_CREATE", 2, message);

  moveTo({ guildId: "guild", channelId: "next", openedAt: Date.parse("2026-12-12T12:00:02Z") });
  socket.dispatch("MESSAGE_CREATE", 3, message);
  socket.dispatch("MESSAGE_CREATE", 4, { ...message, channel_id: "next", content: "Older replay" });
  socket.dispatch("MESSAGE_CREATE", 5, {
    ...message, channel_id: "next", timestamp: "2026-12-12T12:00:02.000Z", content: "Same millisecond",
  });
  socket.dispatch("MESSAGE_CREATE", 6, {
    ...message, channel_id: "next", timestamp: "2026-12-12T12:00:03.000Z", content: "New channel",
  });

  assert.deepEqual(prompts, ["Study this", "New channel"]);
  assert.equal(sockets.length, 1);
  assert.deepEqual(socket.closes, []);
});

test("resumes on a trusted host, accepts replay, and closes intentionally without further work", (t) => {
  const { gateway, sockets, prompts, failures, tick } = setup(t);
  const [original] = sockets;
  original.hello();
  original.ready();
  original.receive({ op: 7 });
  assert.equal(gateway.state, "reconnecting");
  tick(4_999);
  assert.equal(sockets.length, 1);
  tick(1);
  const resumed = sockets[1];
  assert.equal(resumed.url, "wss://gateway-us-east1.discord.gg/?v=10&encoding=json");
  resumed.dispatch("MESSAGE_CREATE", 2, message);
  assert.deepEqual(prompts, []);
  resumed.hello();
  assert.deepEqual(resumed.sent, [{ op: 6, d: { token: "test-token", session_id: "session", seq: 1 } }]);
  original.dispatch("MESSAGE_CREATE", 2, message);
  original.receive({ op: 1 });
  assert.equal(original.sent.length, 1);
  assert.deepEqual(prompts, []);
  resumed.dispatch("MESSAGE_CREATE", 2, message);
  resumed.dispatch("RESUMED", 3, {});
  assert.equal(gateway.state, "connected");
  assert.deepEqual(prompts, ["Study this"]);

  // Another resume starts after the last replayed sequence.
  resumed.disconnect(1006);
  tick(5_000);
  const again = sockets[2];
  again.hello();
  assert.deepEqual(again.sent, [{ op: 6, d: { token: "test-token", session_id: "session", seq: 3 } }]);

  gateway.stop();
  again.receive({ op: 1 });
  again.dispatch("MESSAGE_CREATE", 4, message);
  gateway.start();
  tick(60_000);
  assert.equal(again.sent.length, 1);
  assert.equal(sockets.length, 3);
  assert.deepEqual(again.closes, [1000]);
  assert.deepEqual(prompts, ["Study this"]);
  assert.deepEqual(failures, []);
});

test("rejects untrusted resume addresses and reidentifies when the session expires", (t) => {
  const { gateway, sockets, tick } = setup(t);
  sockets[0].hello();
  sockets[0].ready("wss://gateway.discord.gg.untrusted.example/");
  sockets[0].disconnect(1006);
  tick(5_000);
  assert.equal(sockets[1].url, official);
  sockets[1].hello();
  assert.equal(sockets[1].sent[0].op, 6);
  sockets[1].receive({ op: 9, d: true });
  tick(10_000);
  sockets[2].hello();
  assert.equal(sockets[2].sent[0].op, 6);
  sockets[2].receive({ op: 9, d: false });
  tick(20_000);
  sockets[3].hello();
  assert.equal(sockets[3].sent[0].op, 2);
  sockets[3].ready();
  sockets[3].disconnect(4009);
  tick(5_000);
  assert.equal(sockets[4].url, official);
  sockets[4].hello();
  assert.equal(sockets[4].sent[0].op, 2);
  sockets[4].disconnect(1006);
  gateway.stop();
  tick(60_000);
  assert.equal(sockets.length, 5);
});

test("times out silent handshakes and reports one failure after three retries", (t) => {
  const { sockets, failures, tick } = setup(t);
  for (const [i, delay] of [5_000, 10_000, 20_000].entries()) {
    tick(15_000);
    assert.deepEqual(sockets[i].closes, [4000]);
    tick(delay);
    assert.equal(sockets.length, i + 2);
  }
  sockets[3].receive({ op: 10, d: { heartbeat_interval: 60_000 } });
  tick(15_000);
  assert.deepEqual(sockets[3].closes, [1000]);
  tick(60_000);
  assert.deepEqual(failures, [true]);
  assert.equal(sockets.length, 4);
});

test("fatal Gateway close codes never reconnect", (t) => {
  const { sockets, failures, tick } = setup(t);
  sockets[0].hello();
  sockets[0].disconnect(4014);
  tick(60_000);
  assert.equal(sockets.length, 1);
  assert.deepEqual(failures, [true]);
});
