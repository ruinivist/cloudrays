/* Authored card -> live question -> rating. Verify stale versions and rollback. */
import assert from "node:assert/strict";
import { createEmptyCard, fsrs, Rating } from "ts-fsrs";
import { buttons, channel, clock, posts, practiceProvider } from "./session-runtime.mjs";

/** Repeating and abandoning a question must never count as practice. */
export async function checkQuestions(agent) {
  const socket = await agent.startSession();
  await agent.seed("future", clock.now + 60_000);
  assert.match((await agent.study(channel, "empty")).content, /No cards are due/);

  const due = clock.now;
  await agent.seed("one");
  const first = await agent.study(channel, "first");
  assert.match(first.content, /Question one/);
  assert.equal(agent.canDeliverSession(first.sessionId), true);
  await agent.seed("older", clock.now - 1);
  assert.deepEqual(await agent.study(channel, "again"), first);
  await agent.sleepGateway("abandon");
  assert.deepEqual(await agent.env.STUDY_DB.prepare("SELECT due, fsrs FROM cards WHERE id = 'one'").first(),
    { due, fsrs: null });
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM reviews").all()).results, []);

  // A cold /study must not invite an answer before the socket is ready.
  const cold = await agent.study(channel, "new");
  assert.equal(agent.canDeliverSession(first.sessionId), false);
  assert.equal(agent.canDeliverSession(cold.sessionId), true);
  assert.match(cold.content, /Question older/);
  assert.match(cold.content, /Wait for \/status.*connected/);
  const fresh = await agent.startSession();
  assert.doesNotMatch((await agent.study(channel, "ready")).content, /Wait for/);
  socket.message("study", "stale");
  fresh.message("study", "Lyon");
  fresh.message("study", "ordinary chat");
  await Promise.all(agent.turns);
  assert.ok(agent.prompts.includes("ordinary chat"));
  assert.ok(agent.prompts.some(text => text.includes('"reference":"Paris"')));
  assert.equal(buttons.length, 1);
  assert.deepEqual(buttons[0].map(({ label }) => label), ["Again", "Hard", "Good", "Easy"]);
  assert.ok(posts.some(([, content]) => content.includes("Lyon") && content.includes("Paris")));
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM reviews").all()).results, []);
  await agent.sleepGateway("cleanup");
}

/** Exercise authored hints and cloze feedback on a live lease without rating. */
export async function checkAuthored(agent) {
  const socket = await agent.startSession();
  const { send, responses, requests } = practiceProvider(agent, socket);
  const db = agent.env.STUDY_DB;
  await agent.seed("hints");
  await db.prepare(`UPDATE cards SET hints = '["first clue","second clue"]'`).run();
  const first = await agent.study(channel, "first");
  assert.match(first.content, /hint/);
  const deliver = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 503 });
  socket.message("study", "hint");
  await Promise.all(agent.turns);
  globalThis.fetch = deliver;
  assert.equal(await send("hint"), "first clue");
  assert.deepEqual(await agent.study(channel, "repeat"), first);
  assert.equal(await send("Hint"), "second clue");
  assert.match(await send("hint"), /No more hints/);
  assert.equal(requests.length, 0);
  assert.equal(buttons.length, 0);
  await db.prepare("UPDATE cards SET suspended = 1, version = version + 1").run();
  assert.match((await agent.study(channel, "stale")).content, /No cards/);
  const padding = "long text ".repeat(210);
  await db.prepare(`UPDATE cards SET suspended = 0, kind = 'cloze', hints = '[]', version = 3,
    prompt = ?, answer = ?`).bind(`${padding}[...] and [...]`, `${padding}one and two`).run();
  assert.match((await agent.study(channel, "cloze")).content, /\[...\] and \[...\]/);
  responses.push("Both correct.");
  const parts = [];
  globalThis.fetch = async (url, request) => {
    parts.push(JSON.parse(request.body));
    return deliver(url, request);
  };
  await send("one, two");
  assert.equal(parts.map(part => part.content).join(""), `Both correct.\n${padding}one and two\n\nRate your recall:`);
  assert.ok(parts.every(part => part.content.length <= 2000));
  assert.equal(parts[0].components, undefined);
  assert.equal(parts.at(-1).components[0].components.length, 4);
  assert.match(JSON.stringify(requests[0]), /one and two/);
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].length, 4);
  assert.equal(await db.prepare("SELECT * FROM reviews").first(), null);
  assert.equal(await db.prepare("SELECT version FROM cards").first("version"), 3);
  await agent.sleepGateway("cleanup");
}

/** Check repeated presentations, version changes, rollback and repeated FSRS practice. */
export async function checkRatings(agent) {
  const socket = await agent.startSession();
  let failures = 0;
  agent.env.OTLP = {
    /** Reject exports while real answer and rating transactions run. */
    async ingest() {
      failures++;
      throw new Error("private export failure");
    },
  };
  const due = clock.now;
  await agent.seed("one");

  /** Read the card reference delivered to Discord. */
  const answer = async () => {
    assert.match((await agent.study(channel, "question")).content, /Question one/);
    socket.message("study", "Paris");
    await Promise.all(agent.turns);
    assert.match(posts.at(-1)[1], /Exact match/);
    const [, id, version] = buttons.at(-1)[2].custom_id.split(":");
    return { id, version: Number(version) };
  };

  const old = await answer();
  await Promise.all(agent.turns);
  assert.ok(failures > 0);
  const edited = await answer();
  assert.deepEqual(edited, old);
  await agent.env.STUDY_DB.prepare("UPDATE cards SET version = version + 1").run();
  assert.match(await agent.rateReview(edited, "Hard", "changed"), /out of date/);
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM reviews").all()).results, []);

  const card = await answer();
  // Fail the second statement to verify rollback of the history insert.
  await agent.env.STUDY_DB.prepare("CREATE TRIGGER fail_review BEFORE UPDATE ON cards BEGIN SELECT RAISE(ABORT, 'test rollback'); END").run();
  await assert.rejects(agent.rateReview(card, "Good", "failed"), /test rollback/);
  await agent.env.STUDY_DB.prepare("DROP TRIGGER fail_review").run();
  assert.deepEqual(await agent.env.STUDY_DB.prepare("SELECT due, fsrs FROM cards").first(), { due, fsrs: null });

  const scheduler = fsrs();
  const expected = scheduler.next(createEmptyCard(new Date(due)), new Date(clock.now), Rating.Good).card;
  const next = expected.due.getTime();
  const results = await Promise.all(["first", "race"].map(run => agent.rateReview(card, "Good", run)));
  assert.equal(results.filter(result => result.includes("already rated")).length, 1);
  const confirmation = results.find(result => result.includes("Rated"));
  assert.match(confirmation, /Good/);
  assert.ok(confirmation.includes(`<t:${Math.ceil(next / 1000)}:f>`));
  assert.match(await agent.rateReview(card, "Easy", "duplicate"), /already rated/);
  assert.deepEqual(await agent.env.STUDY_DB.prepare("SELECT card_id, version, rating, reviewed_at, next_due FROM reviews").first(),
    { card_id: card.id, version: card.version, rating: "Good", reviewed_at: clock.now, next_due: next });
  assert.deepEqual(await agent.env.STUDY_DB.prepare("SELECT due, fsrs FROM cards").first(), { due: next, fsrs: JSON.stringify(expected) });
  assert.match((await agent.study(channel, "early")).content, /No cards are due/);

  // A subsequent rating uses saved FSRS state even after the Gateway sleeps.
  clock.now = next;
  const second = await answer();
  await agent.sleepGateway("sleep");
  const repeated = scheduler.next(expected, new Date(clock.now), Rating.Easy).card;
  assert.match(await agent.rateReview(second, "Easy", "second"), /Easy/);
  assert.match(await agent.gatewayStatus(), /asleep/);
  assert.equal((await agent.env.STUDY_DB.prepare("SELECT fsrs FROM cards").first()).fsrs, JSON.stringify(repeated));
  assert.equal((await agent.env.STUDY_DB.prepare("SELECT * FROM reviews").all()).results.length, 2);
}
