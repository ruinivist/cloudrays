/* Saved job -> local day claim -> intercepted DM. Check rearming before delivery. */
import assert from "node:assert/strict";
import { clock, posts, sockets } from "./session-runtime.mjs";

/** Deliver saved SDK jobs with a controlled clock, independent of Gateway alarms. */
export async function checkReminders(agent) {
  clock.now = Date.parse("2032-01-15T12:00:00Z");
  const sql = agent.ctx.storage.sql;
  let sequence = 100000000000000000n;
  /** Simulate an ordered, signed owner interaction. */
  const command = (schedule, time = "19:00", timezone = "Asia/Kolkata", id = String(++sequence)) =>
    agent.reminders({ schedule, time, timezone }, id, clock.now + 300_000, "schedule-test", agent.env.DISCORD_OWNER_ID);
  /** The runtime normally consumes a one-shot job when it fires. */
  const fire = async (job, delay = 0) => {
    clock.now = job.time * 1000 + delay;
    await agent.cancelSchedule(job.id);
    await agent.dailyReminder(job.payload);
  };
  /** Find exactly one active daily job, with or without a second Gateway expiry. */
  const daily = async () => {
    const jobs = (await agent.listSchedules()).filter(job => job.callback === "dailyReminder");
    assert.equal(jobs.length, 1);
    return jobs[0];
  };

  assert.match(await command("show"), /off/);
  assert.deepEqual(await agent.listSchedules(), []);
  assert.match(await command("set", "12:00", "Invalid/Zone"), /IANA/);
  assert.match(await command("set"), /19:00 Asia\/Kolkata/);
  const first = await daily();
  assert.equal(first.time, Date.parse("2032-01-15T13:30:00Z") / 1000);
  assert.match(await agent.gatewayStatus(), /Due cards: 0.*Next job: reminder check/);
  await agent.startSession();
  assert.equal((await agent.listSchedules()).length, 2);
  assert.match(await agent.gatewayStatus(), /Next job: DM expiry/);
  // Include all eight sync results even when long failures would overflow Discord.
  for (let i = 0; i < 8; i++) {
    sql.exec("INSERT INTO repos VALUES (?, ?, ?, ?)", `${"a".repeat(39)}/${"x".repeat(99)}${i}`, String(i),
      "f".repeat(40), "Failed: GitHub request failed. Check public access or retry later.");
  }
  const status = await agent.gatewayStatus();
  assert.ok(status.length <= 2000);
  assert.equal(status.match(/fffffff: Failed/g).length, 8);
  await agent.sleepGateway("sleep");
  assert.equal((await daily()).id, first.id);

  // No due cards: rearm silently. No model, socket or private channel is needed.
  await agent.seed("suspended");
  await agent.env.STUDY_DB.prepare("UPDATE cards SET suspended = 1 WHERE id = 'suspended'").run();
  assert.match(await agent.gatewayStatus(), /Due cards: 0/);
  await agent.seed("future", clock.now + 7 * 86400000);
  await fire(first);
  assert.deepEqual(posts, []);
  assert.equal(sql.exec("SELECT outcome FROM reminder_days").one().outcome, "empty");
  await agent.seed("due");
  await command("set", "19:30");
  const second = await daily();
  assert.equal(second.time, first.time + 86400 + 1800);
  const cards = (await agent.env.STUDY_DB.prepare("SELECT * FROM cards ORDER BY id").all()).results;
  assert.match(await agent.gatewayStatus(), /asleep.*\nDue cards: 1/);

  const dm = { type: 1, id: "123456789012345678" };
  let blocked = false;
  let hold;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    posts.push([url, body]);
    if (hold) {
      hold.started.resolve();
      await hold.release.promise;
    }
    if (blocked) return new Response(null, { status: 403 });
    return Response.json(dm);
  };
  await fire(second);
  await agent.dailyReminder(second.payload);
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[0][1], { recipient_id: "owner" });
  assert.match(posts[1][1].content, /1 card due/);
  assert.equal(posts[1][1].nonce, "cloudrays:2032-01-16");
  assert.equal(sockets.length, 1);
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM cards ORDER BY id").all()).results, cards);

  // Updating the time does not buy a second notification on the same local day.
  const replaced = await daily();
  await command("set", "20:00");
  const third = await daily();
  assert.equal(third.time, second.time + 86400 + 1800);
  blocked = true;
  clock.now = third.time * 1000;
  await agent.dailyReminder(replaced.payload);
  assert.equal(posts.length, 2);
  await fire(third);
  assert.equal(posts.length, 3);
  assert.equal(sql.exec("SELECT outcome FROM reminder_days WHERE day = '2032-01-17'").one().outcome, "failed");
  const fourth = await daily();
  assert.equal(fourth.time, third.time + 86400);

  // A callback arriving tomorrow before check time waits; after check time it catches up once.
  blocked = false;
  await fire(fourth, 86400000 - 300000);
  assert.equal(posts.length, 3);
  const fifth = await daily();
  assert.equal(fifth.time, fourth.time + 86400);
  await fire(fifth, 86400000 + 300000);
  assert.equal(posts.length, 5);
  assert.equal(posts.at(-1)[1].nonce, "cloudrays:2032-01-20");
  const seventh = await daily();
  assert.equal(seventh.time, fifth.time + 2 * 86400);

  // Disabling during DM setup fences the send, old alarms and replayed opt-ins.
  hold = { started: Promise.withResolvers(), release: Promise.withResolvers() };
  const pending = fire(seventh);
  await hold.started.promise;
  await agent.startSession();
  const previousId = String(sequence);
  assert.match(await command("off"), /off/);
  hold.release.resolve();
  await pending;
  assert.match(await command("set", "20:00", "Asia/Kolkata", previousId), /superseded/);
  await agent.dailyReminder(seventh.payload);
  assert.equal(posts.length, 6);
  assert.match(await agent.gatewayStatus(), /connected.*\nDue cards: 1.*off/);
  await agent.expiry();
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM cards ORDER BY id").all()).results, cards);
  await agent.sleepGateway("cleanup");
  assert.deepEqual(await agent.listSchedules(), []);

  // The fixed-name agent survives secret rotation. Its owner's consent does not transfer.
  await command("set");
  const oldOwnerJob = await daily();
  agent.env.DISCORD_OWNER_ID = "replacement";
  assert.match(await command("show"), /off/);
  assert.match(await agent.gatewayStatus(), /Reminders: off.*Next job: none/);
  assert.match(await agent.reminders({ schedule: "off" }, String(++sequence), clock.now + 300000, "stale", "owner"), /owner changed/);
  await fire(oldOwnerJob);
  assert.equal(posts.length, 6);
  assert.deepEqual(await agent.listSchedules(), []);
  assert.match(await command("set"), /19:00 Asia\/Kolkata/);
  await fire(await daily());
  assert.deepEqual(posts.at(-2)[1], { recipient_id: "replacement" });
  await command("off");
}
