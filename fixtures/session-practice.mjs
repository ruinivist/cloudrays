/* Owner request -> temporary question -> feedback and Next. Never save cards. */
import assert from "node:assert/strict";
import { buttons, channel, clock, posts, practiceProvider } from "./session-runtime.mjs";

/** Drive practice through the real model adapter, lease and channel delivery. */
export async function checkPractice(agent) {
  const socket = await agent.startSession();
  const sql = agent.ctx.storage.sql;
  const { requests, responses, delayed, started, request, search, ask, send } = practiceProvider(agent, socket);
  const sha = "a".repeat(40);
  await agent.seed("untouched");
  const cards = (await agent.env.STUDY_DB.prepare("SELECT * FROM cards").all()).results;

  // Inventory is rendered from the index in a single call, without model additions.
  responses.push({ name: "list_repos", args: { display: true } }, { name: "list_notes", args: { display: true, path: "RAFT" } },
    { name: "list_notes", args: { display: true, repo: "removed/notes" } });
  assert.match(await send("Which repos have you indexed?"), /a\/notes` — 1 note/);
  assert.match(await send("Give me a list to choose from"), /1\..*raft\.md.*blob\/a{40}\/raft.md/);
  assert.match(await send("What about removed/notes?"), /No notes matched/);
  assert.equal(requests.length, 3);

  // A choice carries its menu into the next turn and reads the selected note afresh.
  responses.push({ name: "read_note", args: { repo: "a/notes", path: "raft.md" } }, "Raft uses votes [1].");
  assert.match(await send("Recap number 1"), /Raft uses votes.*\[1\]/);
  assert.match(JSON.stringify(requests.at(-2).messages), /raft\.md.*Recap number 1/);
  assert.match(JSON.stringify(requests.at(-1).messages), /majority votes/);

  responses.push("quota");
  assert.match(await send(request), /allowance is exhausted/);

  // Invalid attempts stay in one turn. Only the corrected question reaches Discord.
  responses.push(ask("Invented?"), search, ask("Bad?", "not in the note"), ask("Who votes?"),
    "quota", "Correct: a majority.");
  const first = await send(request);
  assert.match(JSON.stringify(requests.at(-3).messages), /numeric GitHub note source/);
  assert.match(JSON.stringify(requests.at(-1).messages), /Quote not found/);
  assert.doesNotMatch(first, /Invented|Bad\?|Quote not found/);
  assert.ok(first.includes("Who votes?") && first.includes(`/blob/${sha}/raft.md`), first);
  assert.doesNotMatch(first, /hidden reference|majority votes/);
  assert.match(await send("a majority"), /allowance is exhausted/);
  assert.equal(buttons.length, 0);
  assert.match(await send("a majority"), /Correct/);
  const grading = requests.at(-1);
  assert.match(JSON.stringify(grading.messages), /hidden reference.*majority votes.*a majority/);
  assert.ok(!grading.tools?.length);
  assert.deepEqual(buttons[0].map(b => b.label), ["Next question"]);
  const id = buttons[0][0].custom_id.split(":")[1];
  assert.match(await agent.nextPractice("other", id, "wrong"), /no longer active/);

  // A concurrent click cannot start a second generation or reactivate an old question.
  responses.push(search, ask("Why a majority?"), "Just chat.");
  const next = agent.nextPractice(channel, id, "next");
  assert.match(await agent.nextPractice(channel, id, "double"), /no longer active/);
  const second = await next;
  assert.match(second.content, /Why a majority/);
  assert.ok(JSON.stringify(requests.at(-1).messages).includes(request));
  assert.doesNotMatch(JSON.stringify(second), /hidden reference/);
  agent.practiceDelivered(second.practiceId, false);
  assert.equal(await send("hello"), "Just chat.");
  const visible = JSON.stringify(requests.at(-1).messages);
  assert.match(visible, /Who votes\?.*a majority.*Correct: a majority/);
  assert.doesNotMatch(visible, /hidden reference|Why a majority\?|majority votes/);
  assert.match(await agent.nextPractice(channel, id, "stale"), /no longer active/);

  // Exhausted retries give the owner something to review without starting practice.
  responses.push(search, ...Array(31).fill(ask("Bad?", "invented quote")));
  const fallback = await send(request);
  assert.match(fallback, /passage to review/);
  assert.match(fallback, /majority votes/);
  assert.doesNotMatch(fallback, /hidden reference|Bad\?/);
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM cards").all()).results, cards);

  // Interleaving a newer turn must not allow the slow one to replace it.
  responses.push(search, delayed.promise, search, ask("Newer?"));
  const older = agent.chat(request, "old", channel);
  await started.promise;
  const newer = await agent.chat(request, "new", channel);
  delayed.resolve(ask("Older?"));
  assert.match((await older).content, /changed|current practice/);
  assert.match(newer.content, /Newer/);
  agent.practiceDelivered(newer.practiceId, true);
  sql.exec("DELETE FROM repos");
  assert.match(await send("my answer"), /source was removed/);

  sql.exec("INSERT INTO repos VALUES ('a/notes', 'new', ?, 'ok')", sha);
  responses.push(search, ask("Last?"), "After sleep.");
  const last = await agent.chat(request, "slash", channel);
  agent.practiceDelivered(last.practiceId, true);
  await agent.sleepGateway("discard");
  const fresh = await agent.startSession();
  fresh.message("study", "hello");
  await Promise.all(agent.turns);
  assert.equal(posts.at(-1)[1], "After sleep.");
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM cards").all()).results, cards);
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM reviews").all()).results, []);

  // A lost delivery acknowledgement must not block practice for the whole lease.
  responses.push(search, ask("Lost?"));
  const lost = await agent.chat(request, "lost", channel);
  assert.ok(agent.canDeliverPractice(lost.practiceId));
  clock.now += 30_001;
  assert.equal(agent.canDeliverPractice(lost.practiceId), false);

  // Only the second passage from the same URL contains the supporting quote.
  const read = { name: "read_note", args: { repo: "a/notes", path: "raft.md" } };
  responses.push(search, read, ask("Temporary?", "Election timeout."));
  const temporary = await agent.chat(request, "practice", channel);
  assert.doesNotMatch(JSON.stringify(requests.at(-2).messages), /Election timeout/);
  assert.match(temporary.content, /Temporary/);
  assert.ok(agent.canDeliverPractice(temporary.practiceId));
  agent.practiceDelivered(lost.practiceId, true);

  // A scheduled review invalidates even a question awaiting a delivery retry.
  assert.match((await agent.study(channel, "due")).content, /Practice ended.*scheduled review/);
  assert.equal(agent.canDeliverPractice(temporary.practiceId), false);
  agent.practiceDelivered(temporary.practiceId, true);
  agent.replyDelivered(temporary.sessionId, temporary.content);
  fresh.message("study", "Paris");
  await Promise.all(agent.turns);
  assert.match(posts.at(-1)[1], /Exact match/);
  assert.deepEqual(buttons.at(-1).map(b => b.label), ["Again", "Hard", "Good", "Easy"]);
  responses.push("Recap.");
  await agent.chat("What did I just see?", "recap", channel);
  const recap = requests.at(-1).messages.map(message => message.content);
  assert.equal(recap.filter(text => text === temporary.content).length, 1);
  assert.ok(recap.includes("Paris") && recap.includes(posts.at(-1)[1]));
  await agent.sleepGateway("cleanup");
}

/** Check the model contract and storage boundary for long-term requests. */
export async function checkTemporaryOnly(agent) {
  const socket = await agent.startSession();
  const { requests, responses, send } = practiceProvider(agent, socket);
  await agent.seed("untouched");
  const before = await agent.env.STUDY_DB.prepare("SELECT * FROM cards").all();
  responses.push("I can only offer temporary practice.");
  const prompt = "Help me remember Raft long-term.";
  const count = posts.length;
  await send(prompt);
  assert.equal(posts.length, count + 1);
  assert.ok(posts.at(-1)[1].trim());
  assert.equal(requests.length, 1);
  assert.equal(requests[0].messages.at(-1).content, prompt);
  assert.doesNotMatch(JSON.stringify(requests[0].tools), /remember|enroll|save_card|study_set/i);
  assert.match(JSON.stringify(requests[0].messages), /decline briefly without suggesting another workflow/);
  assert.doesNotMatch(JSON.stringify(requests[0]), /study_set|authoring skill/i);
  assert.equal(buttons.length, 0);
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM cards").all()).results, before.results);
  assert.deepEqual((await agent.env.STUDY_DB.prepare("SELECT * FROM reviews").all()).results, []);
  await agent.sleepGateway("cleanup");
}
