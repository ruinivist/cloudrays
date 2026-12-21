/*
 * Discord handler tests: real signatures, fake outbound services
 *
 *   generated Ed25519 key --> sign timestamp + fixture body
 *                                         |
 *                                         v
 *                                  real handleDiscord
 *                                    /           \
 *                           HTTP response    background promise
 *                           PONG or denial    fake agent + fake fetch
 *
 * The signing helper can replace the body after signing or set an older
 * timestamp. That proves the handler checks raw bytes and freshness rather
 * than just accepting a well-formed JSON payload. Signed requests still
 * have a size limit. The PING fixture has no user. The non-owner and
 * missing-prompt fixtures must never reach the agent or start background work.
 *
 * For chat, the fake agent holds its answer until the test has received the
 * deferred response. The fake Discord endpoint then returns a short 429
 * before accepting the retry. Review the assertions for the order of events,
 * the shared edit URL, and disabled mentions. No Discord request is sent.
 * Repository and schedule commands edit only the private reply. The
 * signed owner DM selects where the agent listens. Enrollment and rating tests
 * sign a rendered button ID and reject malformed or unauthorized clicks.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { handleDiscord, postChannelReply } from "../src/discord.ts";

const { privateKey, publicKey } = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
const owner = "123456789012345678";
const app = "234567890123456789";
const guildId = "345678901234567890";
const channelId = "456789012345678901";
const publicKeyHex = Buffer.from(await crypto.subtle.exportKey("raw", publicKey)).toString("hex");
const blocked = {
  DISCORD_PUBLIC_KEY: publicKeyHex,
  DISCORD_OWNER_ID: owner,
  STUDY_AGENT: {
    /** Fail if a rejected interaction reaches the agent binding. */
    getByName: () => assert.fail("this interaction must not reach the agent"),
  },
};
const noBackground = {
  /** Fail if a rejected interaction schedules background work. */
  waitUntil: () => assert.fail("this interaction must not start background work"),
};

/** Sign a Discord fixture, optionally replacing the body after signing. */
async function signedRequest(data, options = {}) {
  const body = JSON.stringify(data);
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const bytes = new TextEncoder().encode(timestamp + body);
  const signature = await crypto.subtle.sign("Ed25519", privateKey, bytes);
  return new Request("https://worker.example/interactions", {
    method: "POST",
    headers: {
      "X-Signature-Timestamp": timestamp,
      "X-Signature-Ed25519": Buffer.from(signature).toString("hex"),
    },
    body: options.body ?? body,
  });
}

const chat = {
  type: 2,
  application_id: app,
  context: 1,
  channel: { id: channelId, type: 1 },
  user: { id: owner },
  token: "test-token",
  data: { name: "chat", options: [{ name: "prompt", value: "a question" }] },
};

test("Discord PING requires a valid, fresh signature but no owner identity", async () => {
  const ping = await handleDiscord(await signedRequest({ type: 1 }), blocked, noBackground);
  assert.deepEqual(await ping.json(), { type: 1 });

  const tampered = await signedRequest({ type: 1 }, { body: '{"type":1} ' });
  assert.equal((await handleDiscord(tampered, blocked, noBackground)).status, 401);

  const stale = await signedRequest({ type: 1 }, { timestamp: Math.floor(Date.now() / 1000) - 301 });
  assert.equal((await handleDiscord(stale, blocked, noBackground)).status, 401);
});

test("signed requests at the 64 KiB limit pass, but larger requests do not", async () => {
  const empty = { type: 1, padding: "" };
  const padding = "x".repeat(64 * 1024 - JSON.stringify(empty).length);

  const withinLimit = await signedRequest({ ...empty, padding });
  const pong = await handleDiscord(withinLimit, blocked, noBackground);
  assert.deepEqual(await pong.json(), { type: 1 });

  const oversized = await signedRequest({ ...empty, padding: `${padding}x` });
  assert.equal((await handleDiscord(oversized, blocked, noBackground)).status, 401);
});

test("only owner commands with a valid prompt can start a model turn", async () => {
  const other = await signedRequest({ ...chat, user: { id: app } });
  const rejected = await handleDiscord(other, blocked, noBackground);
  assert.deepEqual(await rejected.json(), {
    type: 4,
    data: {
      content: "This command is only available to the owner.",
      flags: 64,
      allowed_mentions: { parse: [] },
    },
  });

  const otherSleep = await signedRequest({ ...chat, user: { id: app }, data: { name: "sleep" } });
  const sleepDenied = await handleDiscord(otherSleep, blocked, noBackground);
  assert.equal((await sleepDenied.json()).data.content, "This command is only available to the owner.");

  const empty = await signedRequest({ ...chat, data: { name: "chat" } });
  const invalid = await handleDiscord(empty, blocked, noBackground);
  assert.equal((await invalid.json()).data.content, "Send a prompt of 1 to 1,000 characters.");
});

const start = { ...chat, type: 3, data: { component_type: 2, custom_id: "start_studying" } };

test("commands and buttons require a signed owner bot DM before any work", async () => {
  for (const action of [chat, start]) {
    for (const change of [
      { user: { id: app } }, { user: undefined, member: { user: chat.user } },
      { context: 0 }, { context: 2 }, { context: undefined }, { guild_id: guildId },
      { member: { user: chat.user } }, { channel_id: app }, { channel: undefined, channel_id: channelId },
      { channel: { id: channelId } }, { channel: { id: channelId, type: 3 } },
      { channel: { id: "bad", type: 1 } }, { channel: { id: 123456789012345678, type: 1 } },
    ]) {
      const request = await signedRequest({ ...action, ...change });
      const denial = await (await handleDiscord(request, blocked, noBackground)).json();
      assert.equal(denial.type, 4);
      assert.equal(denial.data.flags, 64);
    }
  }
});

test("only the exact Start studying button can wake study", async () => {
  for (const change of [{ component_type: 3 }, { custom_id: "start_studying:extra" }]) {
    const request = await signedRequest({ ...start, data: { ...start.data, ...change } });
    const result = await handleDiscord(request, blocked, noBackground);
    assert.equal((await result.json()).type, 4);
  }
});

test("an owner chat defers and retries a short rate limit on the original reply", async (t) => {
  const events = [];
  t.mock.method(console, "log", event => events.push(event));
  // Hold the model response until Discord is acknowledged.
  const finished = Promise.withResolvers();
  let background;
  let chatRunId;
  const replyDelivered = t.mock.fn();

  // First edit rate-limited; second edit succeeds.
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  fetch.mock.mockImplementationOnce(async () => new Response(null, {
    status: 429, headers: { "Retry-After": "0.001" },
  }));

  const env = {
    ...blocked,
    STUDY_AGENT: {
      /** Check the fixed agent name and return the controlled chat stub. */
      getByName(name) {
        assert.equal(name, "study");

        return {
          /** Chat receives the signed channel so it can bind practice to the new lease. */
          chat(prompt, runId, target) {
            assert.equal(target, channelId);
            assert.equal(prompt, "a question");
            chatRunId = runId;
            return finished.promise;
          },
          /** Keep the same session alive across both attempts. */
          canDeliverSession(id) { return id === "open"; },
          replyDelivered,
        };
      },
    },
  };

  const result = await handleDiscord(await signedRequest(chat), env, {
    /** Let the test await the follow-up independently of the acknowledgement. */
    waitUntil(promise) { background = promise; },
  });

  assert.deepEqual(await result.json(), { type: 5, data: { flags: 64 } });
  assert.equal(typeof chatRunId, "string");
  assert.equal(fetch.mock.callCount(), 0);

  finished.resolve({ content: "an answer", sessionId: "open" });
  await background;
  assert.deepEqual(replyDelivered.mock.calls.map(call => call.arguments), [["open", "an answer"]]);

  // Both attempts target the original message.
  assert.equal(fetch.mock.callCount(), 2);
  const attempts = events.filter(event => event.event === "http.attempt");
  assert.deepEqual(attempts.map(event => event.status), [429, 200]);
  assert.ok(attempts.every(event => event.ms >= 0 && event.offsetMs >= 0 && event.runId === chatRunId));
  assert.ok(events.some(event => event.event === "discord.rpc" && event.completed && event.runId === chatRunId));
  assert.doesNotMatch(JSON.stringify(events), /test-token|https:|a question|an answer/);
  assert.equal(fetch.mock.calls[1].arguments[0], fetch.mock.calls[0].arguments[0]);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, `https://discord.com/api/v10/webhooks/${app}/test-token/messages/@original`);
  assert.equal(init.method, "PATCH");
  assert.deepEqual(JSON.parse(init.body), { content: "an answer", allowed_mentions: { parse: [] } });
});

test("sleep and a fresh wake in the same DM cancel rate-limited chat and study replies", async (t) => {
  let session;
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    session = "reopened";
    return new Response(null, { status: 429, headers: { "Retry-After": "0.001" } });
  });
  /** Return the session that produced the answer, not just the DM channel. */
  const answer = async () => ({ content: "old answer", sessionId: session });
  const canDeliverSession = t.mock.fn(id => session === id);
  const agent = { chat: answer, study: answer, canDeliverSession };
  const env = { ...blocked, STUDY_AGENT: { getByName: () => agent } };

  for (const interaction of [chat, { ...chat, data: { name: "study" } }, start]) {
    session = "original";
    let background;
    await handleDiscord(await signedRequest(interaction), env, {
      /** Wait through the retry delay. */
      waitUntil(promise) { background = promise; },
    });
    await background;
  }
  assert.equal(fetch.mock.callCount(), 3);
  assert.deepEqual(canDeliverSession.mock.calls.map(call => call.result), [true, false, true, false, true, false]);
});

test("status wakes before inspection and sleep only closes, without starting a model turn", async (t) => {
  const commands = [];
  let background;
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  const env = {
    ...blocked,
    STUDY_AGENT: {
      /** Record exactly which session operation the command dispatches. */
      getByName() {
        return {
          /** Fail if a session-only command starts a model turn. */
          chat() { assert.fail("no model work for session-only commands"); },
          /** Record the signed channel selected by the study command. */
          async study(target, runId) {
            assert.equal(typeof runId, "string");
            commands.push(["study", target]);
            return { content: "A due card", sessionId: "open" };
          },
          /** The study question still belongs to the open DM. */
          canDeliverSession(id) { return id === "open"; },
          replyDelivered: t.mock.fn(),
          /** Record management wakes separately from study's own wake. */
          wakeGateway(target) { commands.push(["wake", target]); return null; },
          /** Read the refreshed socket state. */
          gatewayStatus() { commands.push("status"); return "DM session: connected."; },
          /** Record a request to close the channel session. */
          sleepGateway() { commands.push("sleep"); return "DM session closed."; },
        };
      },
    },
  };

  for (const interaction of [
    { ...chat, channel_id: channelId, data: { name: "study" } },
    start,
    { ...chat, data: { name: "status" } },
    { ...chat, data: { name: "sleep" } },
  ]) {
    const request = await signedRequest(interaction);
    const result = await handleDiscord(request, env, {
      /** Capture the work that runs after the acknowledgement. */
      waitUntil(promise) { background = promise; },
    });
    assert.deepEqual(await result.json(), { type: 5, data: { flags: 64 } });
    await background;
  }

  assert.deepEqual(commands, [["study", channelId], ["study", channelId], ["wake", channelId], "status", "sleep"]);
  assert.deepEqual(
    fetch.mock.calls.map(({ arguments: [, init] }) => JSON.parse(init.body).content),
    [
      "A due card",
      "A due card",
      "DM session: connected.",
      "DM session closed.",
    ],
  );
});

test("owner repo commands wake chat and edit only the private reply", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null));
  const wakeGateway = t.mock.fn(async () => null);
  const repo = t.mock.fn(async () => "Repository result");
  const env = {
    ...blocked,
    STUDY_AGENT: {
      /** Expose no model methods. */
      getByName() { return { repo, wakeGateway }; },
    },
  };

  for (const action of ["add", "list", "sync", "remove"]) {
    const value = "Owner/Study-Notes";
    const options = action === "list" ? undefined : [{ type: 3, name: "repo", value }];
    const data = { name: "repo", options: [{ type: 1, name: action, options }] };
    let background;
    const id = "567890123456789012";
    const timestamp = Math.floor(Date.now() / 1000) - 60;
    const result = await handleDiscord(await signedRequest({ ...chat, id, data }, { timestamp }), env, {
      /** Capture the deferred repository operation. */
      waitUntil(promise) { background = promise; },
    });
    assert.deepEqual(await result.json(), { type: 5, data: { flags: 64 } });
    await background;

    const args = repo.mock.calls.at(-1).arguments;
    assert.deepEqual(wakeGateway.mock.calls.at(-1).arguments, [channelId, args[2]]);
    assert.equal(typeof args[2], "string");
    assert.deepEqual(args, [action, action === "list" ? "" : value, args[2], id, timestamp * 1000 + 300_000]);
    const [url, init] = fetch.mock.calls.at(-1).arguments;
    assert.equal(url, `https://discord.com/api/v10/webhooks/${app}/test-token/messages/@original`);
    assert.equal(init.method, "PATCH");
    assert.deepEqual(JSON.parse(init.body), { content: "Repository result", allowed_mentions: { parse: [] } });
  }
  assert.equal(repo.mock.callCount(), 4);
  assert.equal(wakeGateway.mock.callCount(), 4);
  assert.equal(fetch.mock.callCount(), 4);
});

test("non-owner and malformed repo commands are denied privately before work", async () => {
  const arg = { type: 3, name: "repo", value: "owner/notes" };
  const add = { type: 1, name: "add", options: [arg] };
  const data = { name: "repo", options: [add] };
  const valid = { ...chat, id: "567890123456789012", data };
  for (const interaction of [
    { ...chat, data },
    { ...valid, id: "bad" },
    { ...valid, user: { id: app } },
    { ...valid, type: 3 },
    ...[
      undefined, [], [null], [add, add], [{ ...add, type: 3 }], [{ ...add, name: "unknown" }],
      [{ ...add, name: "list" }], [{ ...add, options: [] }], [{ ...add, options: [arg, arg] }],
      ...[{ type: 4 }, { name: "prompt" }, { value: 42 }, { value: " " }, { value: "x".repeat(141) }]
        .map((change) => [{ ...add, options: [{ ...arg, ...change }] }]),
    ].map((options) => ({ ...valid, data: { ...data, options } })),
  ]) {
    const result = await handleDiscord(await signedRequest(interaction), blocked, noBackground);
    const denial = await result.json();
    assert.equal(denial.type, 4);
    assert.equal(denial.data.flags, 64);
    assert.deepEqual(denial.data.allowed_mentions, { parse: [] });
  }
});

const time = { type: 3, name: "time", value: "09:30" };
const timezone = { type: 3, name: "timezone", value: "America/New_York" };
const set = { type: 1, name: "set", options: [timezone, time] };
const schedule = { ...chat, id: "567890123456789012", data: { name: "schedule", options: [set] } };

test("all schedule commands wake chat and pass only reminder fields and signed metadata", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null));
  const reminders = t.mock.fn(async () => "Reminder result");
  const wakeGateway = t.mock.fn(async () => null);
  const env = { ...blocked, STUDY_AGENT: { getByName: () => ({ reminders, wakeGateway }) } };
  const timestamp = Math.floor(Date.now() / 1000) - 60;

  for (const sub of [{ type: 1, name: "show" }, set, { type: 1, name: "off", options: [] }]) {
    const data = { name: "schedule", options: [sub] };
    let background;
    const result = await handleDiscord(await signedRequest({ ...schedule, data }, { timestamp }), env, {
      /** Capture the deferred schedule operation. */
      waitUntil(promise) { background = promise; },
    });
    assert.deepEqual(await result.json(), { type: 5, data: { flags: 64 } });
    await background;

    const args = reminders.mock.calls.at(-1).arguments;
    assert.deepEqual(wakeGateway.mock.calls.at(-1).arguments, [channelId, args[3]]);
    const command = sub === set ? { schedule: "set", time: time.value, timezone: timezone.value } : { schedule: sub.name };
    assert.equal(typeof args[3], "string");
    assert.deepEqual(args, [command, schedule.id, timestamp * 1000 + 300_000, args[3], owner]);
    const [url, init] = fetch.mock.calls.at(-1).arguments;
    assert.equal(url, `https://discord.com/api/v10/webhooks/${app}/test-token/messages/@original`);
    assert.equal(init.method, "PATCH");
    assert.deepEqual(JSON.parse(init.body), { content: "Reminder result", allowed_mentions: { parse: [] } });
  }
  assert.equal(reminders.mock.callCount(), 3);
  assert.equal(wakeGateway.mock.callCount(), 3);
  assert.equal(fetch.mock.callCount(), 3);
});

test("a wake failure does not block disabling reminders", async (t) => {
  const events = [];
  t.mock.method(console, "log", event => events.push(event));
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null));
  const reminders = t.mock.fn(async () => "Reminders: off.");
  const data = { name: "schedule", options: [{ name: "off", type: 1 }] };
  for (const broken of [false, true]) {
    const first = broken
      ? { wakeGateway: async () => { throw new Error("private"); } }
      : { wakeGateway: async () => "Chat unavailable.", reminders };
    const stubs = [first, { reminders }];
    const env = { ...blocked, STUDY_AGENT: { getByName: () => stubs.shift() } };
    let background;
    await handleDiscord(await signedRequest({ ...schedule, data }), env, {
      /** Capture the deferred response. */
      waitUntil(promise) { background = promise; },
    });
    await background;
    assert.equal(stubs.length, broken ? 0 : 1);
    const [, init] = fetch.mock.calls.at(-1).arguments;
    const warning = broken ? "Could not start DM chat. Try again later." : "Chat unavailable.";
    assert.equal(JSON.parse(init.body).content, `${warning}\nReminders: off.`);
  }
  assert.equal(reminders.mock.callCount(), 2);
  assert.deepEqual(events.filter(event => event.event === "discord.rpc").slice(-2)
    .map(event => [event.operation, event.completed]), [["wakeGateway", false], ["reminders", true]]);
  assert.doesNotMatch(JSON.stringify(events), /private/);
});

test("non-owner and malformed schedules are denied privately before work", async () => {
  const invalidArgs = [
    [], [time], [time, time], [timezone, timezone], [time, timezone, time], [null, timezone],
    ...[{ type: 4 }, { name: "other" }, { options: [] }, { value: 12 }, { value: "9:30" },
      { value: "24:00" }, { value: "23:60" }].map((change) => [{ ...time, ...change }, timezone]),
    ...[null, "", "+05:00", "Bad Zone", "A//B", "x".repeat(65)].map((value) => [time, { ...timezone, value }]),
  ];
  for (const interaction of [
    { ...schedule, user: { id: app } }, { ...schedule, id: undefined }, { ...schedule, id: "bad" },
    ...[
      undefined, [], [null], [set, set], [{ ...set, value: "bad" }], [{ ...set, type: 3 }],
      ...["show", "off", "unknown"].map((name) => [{ ...set, name }]),
      ...invalidArgs.map((options) => [{ ...set, options }]),
    ].map((options) => ({ ...schedule, data: { name: "schedule", options } })),
  ]) {
    const result = await handleDiscord(await signedRequest(interaction), blocked, noBackground);
    const denial = await result.json();
    assert.equal(denial.type, 4);
    assert.equal(denial.data.flags, 64);
    assert.deepEqual(denial.data.allowed_mentions, { parse: [] });
  }
});

test("feedback buttons route a signed owner rating to a private deferred reply", async (t) => {
  const card = { id: crypto.randomUUID(), version: 12 };
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null));
  await postChannelReply(channelId, "test-token", "feedback", () => true, card);
  const { components } = JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.deepEqual(components, [{
    type: 1,
    components: ["Again", "Hard", "Good", "Easy"].map((label) => ({
      type: 2, style: 1, label, custom_id: `review:${card.id}:12:${label}`,
    })),
  }]);

  const button = components[0].components[2];
  const data = { component_type: button.type, custom_id: button.custom_id };
  const request = await signedRequest({ ...chat, type: 3, data });
  const rateReview = t.mock.fn(async () => "Good. Due tomorrow.");
  const env = {
    ...blocked,
    STUDY_AGENT: {
      /** Expose only the review RPC, without a Gateway wake. */
      getByName() { return { rateReview }; },
    },
  };
  let background;
  const response = await handleDiscord(request, env, {
    /** Capture the deferred rating and edit. */
    waitUntil(promise) { background = promise; },
  });
  assert.deepEqual(await response.json(), { type: 5, data: { flags: 64 } });
  await background;

  assert.equal(rateReview.mock.callCount(), 1);
  const [id, label, runId] = rateReview.mock.calls[0].arguments;
  assert.deepEqual(id, card);
  assert.equal(label, "Good");
  assert.equal(typeof runId, "string");
  assert.equal(fetch.mock.callCount(), 2);
  const [url, init] = fetch.mock.calls[1].arguments;
  assert.equal(url, `https://discord.com/api/v10/webhooks/${app}/test-token/messages/@original`);
  assert.equal(init.method, "PATCH");
  assert.equal(JSON.parse(init.body).content, "Good. Due tomorrow.");
});

test("only signed owner controls can preview or confirm the displayed selection", async (t) => {
  const id = crypto.randomUUID();
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null));
  const embeds = [1, 2, 3].map(n => ({ title: `Question ${n}`, description: "x".repeat(1350) }));
  const studyAction = t.mock.fn(async (_, key, action) => action === "preview"
    ? { content: "Sources", previewId: key, embeds } : "Confirmed");
  const agent = {
    chat: async () => ({ content: "3 questions", sessionId: "open", proposal: true, practiceId: id }),
    replyDelivered: t.mock.fn(),
    studyAction, canDeliverPractice: async () => true, practiceDelivered: t.mock.fn(),
  };
  const env = { ...blocked, STUDY_AGENT: { getByName: () => agent } };
  /** Capture the actual private Discord PATCH for a signed command. */
  async function dispatch(interaction) {
    let background;
    const result = await handleDiscord(await signedRequest(interaction), env, {
      /** Capture the deferred owner action. */
      waitUntil(promise) { background = promise; },
    });
    assert.deepEqual(await result.json(), { type: 5, data: { flags: 64 } });
    await background;
    return JSON.parse(fetch.mock.calls.at(-1).arguments[1].body);
  }
  const proposal = await dispatch(chat);
  const controls = proposal.components[0].components;
  assert.deepEqual(controls.map(b => b.label), ["Add all", "Preview", "Practice only"]);
  assert.equal(proposal.embeds, undefined);
  await postChannelReply(channelId, "token", "feedback", () => true, undefined, { id, proposal: false });
  const feedback = JSON.parse(fetch.mock.calls.at(-1).arguments[1].body);
  const remember = feedback.components[0].components[0];
  assert.equal(remember.label, "Remember this");
  for (const button of [...controls, remember]) {
    const data = { component_type: button.type, custom_id: button.custom_id };
    const click = { ...chat, type: 3, data };
    const denied = await handleDiscord(await signedRequest({ ...click, user: { id: app } }), blocked, noBackground);
    assert.match((await denied.json()).data.content, /only available to the owner/);
    const tampered = await signedRequest(click, { body: JSON.stringify({ ...click, id: "changed" }) });
    assert.equal((await handleDiscord(tampered, blocked, noBackground)).status, 401);
    const result = await dispatch(click);
    if (button.label === "Preview") assert.deepEqual(result.embeds, embeds);
    else assert.equal(result.content, "Confirmed");
  }
  assert.deepEqual(studyAction.mock.calls.map(call => call.arguments.slice(0, 3)),
    ["all", "preview", "practice", "remember"].map(action => [channelId, id, action]));
  assert.equal(agent.practiceDelivered.mock.callCount(), 1);
});

test("Next is owner-only, scoped to the signed channel and activated after successful delivery", async (t) => {
  const id = crypto.randomUUID();
  const data = { component_type: 2, custom_id: `practice:${id}:next` };
  const click = { ...chat, type: 3, data };
  const denied = await handleDiscord(await signedRequest({ ...click, user: { id: app } }), blocked, noBackground);
  assert.match((await denied.json()).data.content, /only available to the owner/);

  const studyAction = t.mock.fn(async () => ({ content: "Next?", sessionId: "open", practiceId: "new" }));
  const replyDelivered = t.mock.fn();
  const practiceDelivered = t.mock.fn();
  const canDeliverPractice = t.mock.fn(async () => true);
  const env = { ...blocked, STUDY_AGENT: { getByName: () => ({ studyAction, practiceDelivered, canDeliverPractice, replyDelivered }) } };
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null));
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 403 }));
  for (const sent of [false, true]) {
    if (sent) practiceDelivered.mock.mockImplementationOnce(async () => { throw new Error("lost confirmation"); });
    let background;
    const result = await handleDiscord(await signedRequest(click), env, {
      /** Wait for delivery before asserting activation. */
      waitUntil(promise) { background = promise; },
    });
    assert.deepEqual(await result.json(), { type: 5, data: { flags: 64 } });
    await background;
    assert.deepEqual(studyAction.mock.calls.at(-1).arguments.slice(0, 3), [channelId, id, "next"]);
    assert.deepEqual(practiceDelivered.mock.calls.at(-1).arguments, ["new", sent]);
  }
  assert.deepEqual(practiceDelivered.mock.calls.map(call => call.arguments[1]), [false, true, true]);
  assert.deepEqual(replyDelivered.mock.calls.map(call => call.arguments), [["open", "Next?"]]);
});

test("a private practice retry cannot deliver a question replaced by a due review", async (t) => {
  let current = true;
  const canDeliverPractice = t.mock.fn(async id => id === "pending" && current);
  const practiceDelivered = t.mock.fn();
  const agent = { chat: async () => ({ content: "Discarded?", practiceId: "pending" }), canDeliverPractice, practiceDelivered };
  const env = { ...blocked, STUDY_AGENT: { getByName: () => agent } };
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    current = false;
    return new Response(null, { status: 429, headers: { "Retry-After": "0.001" } });
  });
  let background;
  await handleDiscord(await signedRequest(chat), env, {
    /** Observe both checks around the retry delay. */
    waitUntil(promise) { background = promise; },
  });
  await background;
  assert.equal(canDeliverPractice.mock.callCount(), 2);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(practiceDelivered.mock.calls[0].arguments, ["pending", false]);
});

test("non-owner and malformed rating clicks are denied privately without work", async () => {
  const id = "abcdef01-2345-4678-9abc-def012345678";
  const data = { component_type: 2, custom_id: `review:${id}:1:Good` };
  const click = { ...chat, type: 3, data };
  for (const interaction of [
    { ...click, user: { id: app } },
    { ...click, type: 2 },
    { ...click, data: { ...data, component_type: 3, name: "study" } },
    ...[
      `review:${id}:Good`, `review:${id}:0:Good`, `review:${id}:9007199254740992:Good`,
      null, [data.custom_id], `other:${id}:1:Good`, `review:${id}:1:good`, `${data.custom_id}:extra`,
      `review:${id.toUpperCase()}:1:Good`, `review:${id.replace("-4", "-1")}:1:Good`,
      `review:${id.replace("-9", "-0")}:1:Good`, "review:bad:1:Good",
      `practice:${id}:1:Good`, `practice:${id}:next:extra`, "practice:bad:next",
    ].map((custom_id) => ({ ...click, data: { ...data, custom_id } })),
  ]) {
    const result = await handleDiscord(await signedRequest(interaction), blocked, noBackground);
    const denial = await result.json();
    assert.equal(denial.type, 4);
    assert.equal(denial.data.flags, 64);
  }
});

test("channel delivery retries a short rate limit only while the channel lease is current", async (t) => {
  /** Simulate a rate limit with a 1 ms retry delay. */
  const limited = () => new Response(null, { status: 429, headers: { "Retry-After": "0.001" } });
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 200 }));
  fetch.mock.mockImplementationOnce(async () => limited());

  assert.equal(await postChannelReply(channelId, "test-token", "an answer", () => true), 200);
  assert.equal(fetch.mock.callCount(), 2);
  const [url, init] = fetch.mock.calls[1].arguments;
  assert.equal(url, `https://discord.com/api/v10/channels/${channelId}/messages`);
  assert.equal(init.method, "POST");
  assert.deepEqual(JSON.parse(init.body), { content: "an answer", allowed_mentions: { parse: [] } });

  // A move or sleep invalidates the lease after the first attempt.
  let current = true;
  fetch.mock.mockImplementationOnce(async () => {
    current = false;
    return limited();
  });
  assert.equal(await postChannelReply(channelId, "test-token", "an answer", () => current), null);
  assert.equal(fetch.mock.callCount(), 3);
  fetch.mock.mockImplementationOnce(async () => new Response(null, { status: 429 }));
  assert.equal(await postChannelReply(channelId, "test-token", "an answer", () => false), 429);
  assert.equal(fetch.mock.callCount(), 4);
});
